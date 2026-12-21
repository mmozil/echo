"""Database SQLite para Echo — biblioteca de documentos e progresso de leitura.

Modelo de propriedade (dono):
    documents.user_id                       → quem é o dono do documento
    reading_progress(user_id, document_id)  → progresso é POR PESSOA, não global

Nenhuma das duas existia antes de 08/2026: sem coluna de dono no modelo de
dados, proteger as rotas não bastaria — não havia contra o que comparar a
sessão. As funções de leitura recebem user_id de propósito: quem esquecer de
passar quebra a chamada, em vez de vazar dado calado.
"""

import sqlite3
import os
import uuid
import hashlib
import secrets
import logging
from datetime import datetime

logger = logging.getLogger("echo.db")

DB_PATH = os.environ.get("DB_PATH", "/app/data/echo.db")

# A sessao vale 30 dias e o USO renova (janela deslizante). Antes nao vencia
# nunca: token vazado valia para sempre.
SESSAO_DIAS = int(os.environ.get("ECHO_SESSAO_DIAS", "30"))


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db():
    conn = get_db()
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            user_id TEXT,
            title TEXT NOT NULL,
            filename TEXT NOT NULL,
            total_pages INTEGER DEFAULT 0,
            total_chunks INTEGER DEFAULT 0,
            file_size INTEGER DEFAULT 0,
            cover_color TEXT DEFAULT '#003083',
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS chunks (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            page_number INTEGER DEFAULT 0,
            text_content TEXT NOT NULL,
            audio_path TEXT,
            duration_ms INTEGER DEFAULT 0,
            FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS reading_progress (
            user_id TEXT NOT NULL,
            document_id TEXT NOT NULL,
            current_chunk INTEGER DEFAULT 0,
            position_ms INTEGER DEFAULT 0,
            last_read_at TEXT DEFAULT (datetime('now')),
            PRIMARY KEY (user_id, document_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(document_id, chunk_index);

        -- Marcador = um trecho guardado, com nota opcional. Aponta para o
        -- NÚMERO do trecho (é por ele que o leitor navega) e guarda a página
        -- e o começo do texto para a lista se explicar sozinha.
        CREATE TABLE IF NOT EXISTS marcadores (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            document_id TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            pagina INTEGER DEFAULT 0,
            trecho TEXT DEFAULT '',
            nota TEXT DEFAULT '',
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_marcadores_doc ON marcadores(user_id, document_id, chunk_index);

        -- Resultado da IA (resumo, quiz, roteiro de podcast) guardado: pedir o
        -- resumo do mesmo capítulo duas vezes não paga duas vezes.
        CREATE TABLE IF NOT EXISTS ia_resultados (
            document_id TEXT NOT NULL,
            tipo TEXT NOT NULL,
            escopo TEXT NOT NULL,
            conteudo TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now')),
            PRIMARY KEY (document_id, tipo, escopo),
            FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
        );
    """)
    conn.commit()
    _migrar_schema(conn)
    _apagar_sessoes_vencidas(conn)
    conn.close()


# --- Migração idempotente -------------------------------------------------
# CREATE TABLE IF NOT EXISTS não altera tabela que já existe: num banco antigo
# ele é no-op e a coluna nova nunca apareceria. Por isso cada passo abaixo
# checa PRAGMA table_info antes de mexer — e pode rodar em todo boot sem efeito.

def _colunas(conn, tabela: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({tabela})").fetchall()}


def _migrar_schema(conn):
    _migrar_sessions_expiracao(conn)
    _migrar_users_voice(conn)
    _migrar_documents_user_id(conn)
    _adotar_documentos_orfaos(conn)
    _migrar_reading_progress_por_usuario(conn)
    _migrar_documents_processamento(conn)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id)")
    conn.commit()


def _migrar_documents_processamento(conn):
    """Documento passa a ter ESTADO: processando → pronto (ou erro).

    Foto e PDF escaneado passam por OCR, que leva minutos num livro inteiro —
    não cabe dentro do pedido de upload (a Cloudflare corta em 100 s). O
    documento nasce «processando», o trabalho segue em segundo plano, e a
    tela mostra o andamento. Documento que já existia é «pronto» (o DEFAULT).
    """
    cols = _colunas(conn, "documents")
    novas = {
        "status": "TEXT DEFAULT 'pronto'",
        "status_detalhe": "TEXT DEFAULT ''",
        "progresso_atual": "INTEGER DEFAULT 0",
        "progresso_total": "INTEGER DEFAULT 0",
        "origem": "TEXT DEFAULT 'pdf'",
        "autor": "TEXT DEFAULT ''",
    }
    for nome, tipo in novas.items():
        if nome not in cols:
            conn.execute(f"ALTER TABLE documents ADD COLUMN {nome} {tipo}")


def _migrar_sessions_expiracao(conn):
    """Da prazo as sessoes — inclusive as que ja existiam.

    As antigas ganham prazo A PARTIR DE AGORA, nao do created_at: quase todas
    as 49 que existiam ja passavam de 30 dias de idade, e contar do created_at
    deslogaria o dono da web e do app no segundo do deploy, sem ele entender
    por que. Contando de agora o risco antigo tambem morre — so que em 30
    dias, e sem derrubar ninguem no meio da leitura.
    """
    if "expires_at" in _colunas(conn, "sessions"):
        return
    conn.execute("ALTER TABLE sessions ADD COLUMN expires_at TEXT")
    conn.execute(
        "UPDATE sessions SET expires_at = datetime('now', ?) WHERE expires_at IS NULL",
        (f"+{SESSAO_DIAS} days",),
    )
    conn.commit()
    n = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
    logger.warning("MIGRACAO: sessions.expires_at criada — %d sessao(oes) com prazo a partir de agora", n)


def _migrar_users_voice(conn):
    """Voz escolhida vive na CONTA, não no navegador.

    O dono quer a mesma voz na web e no app, e localStorage não atravessa
    aparelho nem sobrevive a um logout. Fica NULL para quem nunca escolheu.
    """
    if "voice" in _colunas(conn, "users"):
        return
    conn.execute("ALTER TABLE users ADD COLUMN voice TEXT")
    conn.commit()
    logger.warning("MIGRACAO: coluna users.voice criada")


def _migrar_documents_user_id(conn):
    if "user_id" in _colunas(conn, "documents"):
        return
    # Sem NOT NULL: as linhas existentes ficam NULL (órfãs) e são adotadas no
    # passo seguinte. Exigir NOT NULL aqui obrigaria a chutar um dono no ALTER.
    conn.execute("ALTER TABLE documents ADD COLUMN user_id TEXT REFERENCES users(id)")
    conn.commit()
    logger.warning("MIGRACAO: coluna documents.user_id criada")


def _adotar_documentos_orfaos(conn):
    """Documento sem dono vai para o usuário MAIS ANTIGO da instância.

    O upload não pedia login, então os documentos legados não têm dono
    registrado. Em produção existe um único usuário, que é o dono real.
    Depois desta correção nenhum órfão novo nasce (upload exige sessão).
    Órfão nunca é apagado nem escondido para sempre: se ainda não houver
    usuário, a adoção é adiada para o próximo boot.
    """
    orfaos = conn.execute("SELECT COUNT(*) FROM documents WHERE user_id IS NULL").fetchone()[0]
    if not orfaos:
        return
    dono = conn.execute("SELECT id, email FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1").fetchone()
    if not dono:
        logger.error("MIGRACAO: %d documento(s) orfao(s) e nenhum usuario — adocao adiada "
                     "para o proximo boot (nada foi apagado)", orfaos)
        return
    conn.execute("UPDATE documents SET user_id = ? WHERE user_id IS NULL", (dono["id"],))
    conn.commit()
    logger.warning("MIGRACAO: %d documento(s) orfao(s) atribuido(s) a %s (%s)",
                   orfaos, dono["email"], dono["id"])


def _migrar_reading_progress_por_usuario(conn):
    """reading_progress tinha document_id como PRIMARY KEY (progresso global).

    Para a chave virar (user_id, document_id) o SQLite exige recriar a tabela —
    não existe ALTER TABLE que troque chave primária. As linhas existentes são
    preservadas, herdando o dono do documento.
    """
    if "user_id" in _colunas(conn, "reading_progress"):
        return
    conn.execute("PRAGMA foreign_keys=OFF")
    try:
        conn.executescript("""
            CREATE TABLE reading_progress_novo (
                user_id TEXT NOT NULL,
                document_id TEXT NOT NULL,
                current_chunk INTEGER DEFAULT 0,
                position_ms INTEGER DEFAULT 0,
                last_read_at TEXT DEFAULT (datetime('now')),
                PRIMARY KEY (user_id, document_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
            );

            INSERT INTO reading_progress_novo (user_id, document_id, current_chunk, position_ms, last_read_at)
            SELECT d.user_id, rp.document_id, rp.current_chunk, rp.position_ms, rp.last_read_at
            FROM reading_progress rp
            JOIN documents d ON d.id = rp.document_id
            WHERE d.user_id IS NOT NULL;

            DROP TABLE reading_progress;
            ALTER TABLE reading_progress_novo RENAME TO reading_progress;
        """)
        conn.commit()
        migradas = conn.execute("SELECT COUNT(*) FROM reading_progress").fetchone()[0]
        logger.warning("MIGRACAO: reading_progress agora e por usuario (%d linha(s) preservada(s))", migradas)
    finally:
        conn.execute("PRAGMA foreign_keys=ON")


# --- Auth ---

def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    hashed = hashlib.sha256((salt + password).encode()).hexdigest()
    return f"{salt}:{hashed}"


def _verify_password(password: str, password_hash: str) -> bool:
    salt, hashed = password_hash.split(":")
    return hashlib.sha256((salt + password).encode()).hexdigest() == hashed


def create_user(name: str, email: str, password: str) -> str | None:
    """Cria usuário. Se email já existe, retorna None."""
    normalized = email.lower().strip()
    user_id = str(uuid.uuid4())[:8]
    conn = get_db()
    try:
        conn.execute(
            "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)",
            (user_id, name, normalized, _hash_password(password)),
        )
        conn.commit()
        logger.info("Usuário criado: %s (%s)", normalized, user_id)
    except sqlite3.IntegrityError:
        logger.warning("Email já cadastrado: %s", normalized)
        conn.close()
        return None
    conn.close()
    return user_id


def create_or_update_user(name: str, email: str, password: str) -> tuple[str, bool]:
    """Cria usuário ou atualiza senha se já existe. Retorna (user_id, is_new)."""
    normalized = email.lower().strip()
    conn = get_db()
    row = conn.execute("SELECT id FROM users WHERE email = ?", (normalized,)).fetchone()
    if row:
        conn.execute(
            "UPDATE users SET password_hash = ?, name = ? WHERE email = ?",
            (_hash_password(password), name, normalized),
        )
        conn.commit()
        user_id = row["id"]
        logger.info("Senha atualizada para: %s (%s)", normalized, user_id)
        conn.close()
        return user_id, False
    user_id = str(uuid.uuid4())[:8]
    conn.execute(
        "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)",
        (user_id, name, normalized, _hash_password(password)),
    )
    conn.commit()
    logger.info("Usuário criado: %s (%s)", normalized, user_id)
    conn.close()
    return user_id, True


def reset_user_password(email: str, new_password: str) -> bool:
    normalized = email.lower().strip()
    conn = get_db()
    row = conn.execute("SELECT id FROM users WHERE email = ?", (normalized,)).fetchone()
    if not row:
        logger.warning("Reset senha: email não encontrado: %s", normalized)
        conn.close()
        return False
    conn.execute("UPDATE users SET password_hash = ? WHERE email = ?", (_hash_password(new_password), normalized))
    conn.commit()
    logger.info("Senha resetada para: %s", normalized)
    conn.close()
    return True


def authenticate_user(email: str, password: str) -> dict | None:
    normalized = email.lower().strip()
    conn = get_db()
    row = conn.execute("SELECT * FROM users WHERE email = ?", (normalized,)).fetchone()
    conn.close()
    if not row:
        logger.warning("Login falhou — email não encontrado: %s", normalized)
        return None
    if not _verify_password(password, row["password_hash"]):
        logger.warning("Login falhou — senha incorreta para: %s", normalized)
        return None
    logger.info("Login OK: %s (%s)", normalized, row["id"])
    return dict(row)


def list_users() -> list[dict]:
    conn = get_db()
    rows = conn.execute("SELECT id, name, email, created_at FROM users ORDER BY created_at DESC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def _apagar_sessoes_vencidas(conn=None) -> int:
    proprio = conn is None
    conn = conn or get_db()
    cur = conn.execute("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= datetime('now')")
    conn.commit()
    if cur.rowcount:
        logger.info("Sessoes vencidas removidas: %d", cur.rowcount)
    if proprio:
        conn.close()
    return cur.rowcount


def create_session(user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    conn = get_db()
    conn.execute(
        "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', ?))",
        (token, user_id, f"+{SESSAO_DIAS} days"),
    )
    conn.commit()
    _apagar_sessoes_vencidas(conn)
    conn.close()
    return token


def get_user_voice(user_id: str) -> str | None:
    conn = get_db()
    row = conn.execute("SELECT voice FROM users WHERE id = ?", (user_id,)).fetchone()
    conn.close()
    return row["voice"] if row else None


def set_user_voice(user_id: str, voice: str):
    conn = get_db()
    conn.execute("UPDATE users SET voice = ? WHERE id = ?", (voice, user_id))
    conn.commit()
    conn.close()
    logger.info("Voz de %s agora e %s", user_id, voice)


def get_user_by_session(token: str) -> dict | None:
    """Resolve a sessao E renova o prazo (janela deslizante).

    A validacao mora aqui, na LEITURA, e nao so na criacao: este e o unico
    ponto por onde toda requisicao autenticada passa. Quem le todo dia nunca
    e deslogado; quem sumiu por 30 dias perde a sessao.
    """
    conn = get_db()
    row = conn.execute("""
        SELECT u.id, u.name, u.email, u.voice FROM users u
        JOIN sessions s ON u.id = s.user_id
        WHERE s.token = ?
          AND (s.expires_at IS NULL OR s.expires_at > datetime('now'))
    """, (token,)).fetchone()

    if not row:
        # Vencida sai do banco na hora — credencial morta nao fica viva
        conn.execute("DELETE FROM sessions WHERE token = ? AND expires_at <= datetime('now')", (token,))
        conn.commit()
        conn.close()
        return None

    # Renova o prazo, mas no maximo uma escrita por dia por sessao
    conn.execute(
        "UPDATE sessions SET expires_at = datetime('now', ?) "
        "WHERE token = ? AND (expires_at IS NULL OR expires_at < datetime('now', ?))",
        (f"+{SESSAO_DIAS} days", token, f"+{SESSAO_DIAS - 1} days"),
    )
    conn.commit()
    conn.close()
    return dict(row)


def delete_session(token: str):
    conn = get_db()
    conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    conn.commit()
    conn.close()


# --- Documents ---

def create_document(user_id: str, title: str, filename: str, total_pages: int,
                    total_chunks: int, file_size: int, status: str = "pronto",
                    origem: str = "pdf", status_detalhe: str = "") -> str:
    doc_id = str(uuid.uuid4())[:8]
    colors = ["#1A1A1A", "#2D2D2D", "#404040", "#525252", "#374151", "#1F2937", "#111827"]
    color = colors[hash(title) % len(colors)]
    conn = get_db()
    conn.execute(
        "INSERT INTO documents (id, user_id, title, filename, total_pages, total_chunks, file_size, cover_color, "
        "status, origem, status_detalhe) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (doc_id, user_id, title, filename, total_pages, total_chunks, file_size, color,
         status, origem, status_detalhe),
    )
    conn.execute(
        "INSERT INTO reading_progress (user_id, document_id, current_chunk, position_ms) VALUES (?, ?, 0, 0)",
        (user_id, doc_id),
    )
    conn.commit()
    conn.close()
    return doc_id


def list_documents(user_id: str) -> list[dict]:
    """Biblioteca do usuário — nunca lista documento de outro dono."""
    conn = get_db()
    rows = conn.execute("""
        SELECT d.*, rp.current_chunk, rp.last_read_at
        FROM documents d
        LEFT JOIN reading_progress rp ON rp.document_id = d.id AND rp.user_id = d.user_id
        WHERE d.user_id = ?
        ORDER BY rp.last_read_at DESC, d.created_at DESC
    """, (user_id,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_document(doc_id: str) -> dict | None:
    """Documento sem filtro de dono — só para uso interno de manutenção.

    Rota HTTP nenhuma deve chamar esta função: use get_document_for_user.
    """
    conn = get_db()
    row = conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def get_document_for_user(doc_id: str, user_id: str) -> dict | None:
    """Documento do dono. Documento de outra pessoa devolve None (vira 404)."""
    conn = get_db()
    row = conn.execute(
        "SELECT * FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user_id),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def count_documents_with_filename(filename: str, exclude_doc_id: str = "") -> int:
    """Quantos OUTROS documentos apontam para o mesmo arquivo em disco.

    O upload antigo gravava com o nome original do arquivo: dois documentos
    podiam compartilhar o mesmo PDF. Apagar um não pode apagar o PDF do outro.
    """
    conn = get_db()
    row = conn.execute(
        "SELECT COUNT(*) FROM documents WHERE filename = ? AND id <> ?",
        (filename, exclude_doc_id),
    ).fetchone()
    conn.close()
    return row[0]


def delete_document(doc_id: str):
    conn = get_db()
    conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
    conn.commit()
    conn.close()


def set_document_status(doc_id: str, status: str, detalhe: str | None = None,
                        atual: int | None = None, total: int | None = None):
    campos, valores = ["status = ?", "updated_at = datetime('now')"], [status]
    if detalhe is not None:
        campos.append("status_detalhe = ?")
        valores.append(detalhe)
    if atual is not None:
        campos.append("progresso_atual = ?")
        valores.append(atual)
    if total is not None:
        campos.append("progresso_total = ?")
        valores.append(total)
    conn = get_db()
    conn.execute(f"UPDATE documents SET {', '.join(campos)} WHERE id = ?", (*valores, doc_id))
    conn.commit()
    conn.close()


def finish_document(doc_id: str, *, title: str | None = None, total_pages: int, total_chunks: int,
                    file_size: int, autor: str | None = None, origem: str | None = None,
                    status: str = "pronto", detalhe: str = ""):
    """Fecha o processamento: números finais + estado «pronto»."""
    campos = ["total_pages = ?", "total_chunks = ?", "file_size = ?", "status = ?", "status_detalhe = ?",
              "progresso_atual = 0", "progresso_total = 0", "updated_at = datetime('now')"]
    valores: list = [total_pages, total_chunks, file_size, status, detalhe]
    for nome, valor in (("title", title), ("autor", autor), ("origem", origem)):
        if valor:
            campos.append(f"{nome} = ?")
            valores.append(valor)
    conn = get_db()
    conn.execute(f"UPDATE documents SET {', '.join(campos)} WHERE id = ?", (*valores, doc_id))
    conn.commit()
    conn.close()


def rename_document(doc_id: str, title: str):
    conn = get_db()
    conn.execute("UPDATE documents SET title = ?, updated_at = datetime('now') WHERE id = ?", (title, doc_id))
    conn.commit()
    conn.close()


def list_documents_processing() -> list[dict]:
    """Documentos que ficaram no meio do caminho (servidor reiniciou)."""
    conn = get_db()
    rows = conn.execute("SELECT * FROM documents WHERE status IN ('processando', 'acrescentando')").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def next_chunk_index(document_id: str) -> int:
    conn = get_db()
    row = conn.execute("SELECT MAX(chunk_index) FROM chunks WHERE document_id = ?", (document_id,)).fetchone()
    conn.close()
    return (row[0] + 1) if row and row[0] is not None else 0


# --- Marcadores -------------------------------------------------------------

def create_marcador(user_id: str, document_id: str, chunk_index: int, pagina: int,
                    trecho: str, nota: str = "") -> dict:
    mid = str(uuid.uuid4())[:8]
    conn = get_db()
    conn.execute(
        "INSERT INTO marcadores (id, user_id, document_id, chunk_index, pagina, trecho, nota) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (mid, user_id, document_id, chunk_index, pagina, trecho, nota),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM marcadores WHERE id = ?", (mid,)).fetchone()
    conn.close()
    return dict(row)


def list_marcadores(user_id: str, document_id: str | None = None) -> list[dict]:
    conn = get_db()
    if document_id:
        rows = conn.execute(
            "SELECT * FROM marcadores WHERE user_id = ? AND document_id = ? ORDER BY chunk_index, created_at",
            (user_id, document_id),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT m.*, d.title AS documento FROM marcadores m JOIN documents d ON d.id = m.document_id "
            "WHERE m.user_id = ? ORDER BY m.created_at DESC",
            (user_id,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def update_marcador(marcador_id: str, user_id: str, nota: str) -> dict | None:
    conn = get_db()
    conn.execute(
        "UPDATE marcadores SET nota = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
        (nota, marcador_id, user_id),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM marcadores WHERE id = ? AND user_id = ?", (marcador_id, user_id)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_marcador(marcador_id: str, user_id: str) -> bool:
    conn = get_db()
    n = conn.execute("DELETE FROM marcadores WHERE id = ? AND user_id = ?", (marcador_id, user_id)).rowcount
    conn.commit()
    conn.close()
    return n > 0


# --- Resultados da IA ------------------------------------------------------

def get_ia_resultado(document_id: str, tipo: str, escopo: str) -> str | None:
    conn = get_db()
    row = conn.execute(
        "SELECT conteudo FROM ia_resultados WHERE document_id = ? AND tipo = ? AND escopo = ?",
        (document_id, tipo, escopo),
    ).fetchone()
    conn.close()
    return row[0] if row else None


def set_ia_resultado(document_id: str, tipo: str, escopo: str, conteudo: str):
    conn = get_db()
    conn.execute(
        "INSERT INTO ia_resultados (document_id, tipo, escopo, conteudo) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(document_id, tipo, escopo) DO UPDATE SET conteudo = excluded.conteudo, "
        "created_at = datetime('now')",
        (document_id, tipo, escopo, conteudo),
    )
    conn.commit()
    conn.close()


def delete_ia_resultados(document_id: str, tipo: str | None = None):
    conn = get_db()
    if tipo:
        conn.execute("DELETE FROM ia_resultados WHERE document_id = ? AND tipo = ?", (document_id, tipo))
    else:
        conn.execute("DELETE FROM ia_resultados WHERE document_id = ?", (document_id,))
    conn.commit()
    conn.close()


# --- Chunks ---

def save_chunk(document_id: str, chunk_index: int, page_number: int, text_content: str) -> str:
    chunk_id = str(uuid.uuid4())[:8]
    conn = get_db()
    conn.execute(
        "INSERT INTO chunks (id, document_id, chunk_index, page_number, text_content) VALUES (?, ?, ?, ?, ?)",
        (chunk_id, document_id, chunk_index, page_number, text_content),
    )
    conn.commit()
    conn.close()
    return chunk_id


def get_chunks(document_id: str) -> list[dict]:
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM chunks WHERE document_id = ? ORDER BY chunk_index",
        (document_id,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_chunk(document_id: str, chunk_index: int) -> dict | None:
    conn = get_db()
    row = conn.execute(
        "SELECT * FROM chunks WHERE document_id = ? AND chunk_index = ?",
        (document_id, chunk_index),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def get_chunk_owner(chunk_id: str) -> str | None:
    """Dono do documento a que o chunk pertence.

    Usado por /api/audio/{filename}: o MP3 se chama {chunk_id}_{hash}.mp3,
    então dá para provar a propriedade do arquivo sem índice novo — senão
    qualquer pessoa logada leria o áudio do livro de qualquer outra.
    """
    conn = get_db()
    row = conn.execute("""
        SELECT d.user_id FROM chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE c.id = ?
    """, (chunk_id,)).fetchone()
    conn.close()
    return row["user_id"] if row else None


def update_chunk_audio(chunk_id: str, audio_path: str, duration_ms: int):
    conn = get_db()
    conn.execute(
        "UPDATE chunks SET audio_path = ?, duration_ms = ? WHERE id = ?",
        (audio_path, duration_ms, chunk_id),
    )
    conn.commit()
    conn.close()


# --- Progress (por usuário) ---

def update_progress(user_id: str, document_id: str, current_chunk: int, position_ms: int = 0):
    """UPSERT: a linha pode não existir (ex.: documento adotado na migração)."""
    conn = get_db()
    conn.execute("""
        INSERT INTO reading_progress (user_id, document_id, current_chunk, position_ms, last_read_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id, document_id) DO UPDATE SET
            current_chunk = excluded.current_chunk,
            position_ms = excluded.position_ms,
            last_read_at = excluded.last_read_at
    """, (user_id, document_id, current_chunk, position_ms, datetime.now().isoformat()))
    conn.commit()
    conn.close()


def get_progress(user_id: str, document_id: str) -> dict | None:
    conn = get_db()
    row = conn.execute(
        "SELECT * FROM reading_progress WHERE user_id = ? AND document_id = ?",
        (user_id, document_id),
    ).fetchone()
    conn.close()
    return dict(row) if row else None
