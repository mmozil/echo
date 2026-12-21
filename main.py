"""Echo — Seus documentos ganham voz.

Upload de PDFs → extração de texto → TTS com Microsoft Edge (AntonioNeural).

SEGURANÇA — toda rota de documento exige sessão e filtra pelo dono.
Documento de outra pessoa responde 404 (e não 403) de propósito: 403 confirma
que aquele id existe, o que já é vazamento de informação.
"""

import os
import re
import glob
import uuid
import shutil
import asyncio
import json
import logging
from pathlib import Path

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, StreamingResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.gzip import GZipMiddleware
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel

from src.database import init_db, create_document, list_documents, get_document_for_user, delete_document
from src.database import count_documents_with_filename, get_chunk_owner
from src.database import save_chunk, get_chunks, get_chunk, update_chunk_audio, update_progress, get_progress
from src.database import create_user, create_or_update_user, authenticate_user, create_session, get_user_by_session, delete_session, reset_user_password, list_users
from src.database import get_user_voice, set_user_voice
from src.database import (set_document_status, finish_document, rename_document, list_documents_processing,
                          next_chunk_index, delete_ia_resultados, get_document)
from src.database import (create_marcador, list_marcadores, update_marcador, delete_marcador,
                          get_ia_resultado, set_ia_resultado)
from src import ia
from src.importar import (ImportacaoRecusada, detectar_tipo, converter, texto_para_pdf, baixar,
                          acrescentar_paginas, ocr_disponivel, paginas_sem_texto, _titulo_do_nome)
from src.pdf_parser import extract_text_from_pdf, chunk_pages, get_pdf_info, extract_cover, render_page, get_toc, get_word_positions_on_page

# Logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(levelname)s: %(message)s")
logger = logging.getLogger("echo")

PAGES_DIR = os.environ.get("PAGES_DIR", "/app/data/pages")

COVERS_DIR = os.environ.get("COVERS_DIR", "/app/data/covers")
from src.tts_service import generate_audio, generate_audio_stream, list_voices, voz_valida, NOMES_VALIDOS

UPLOAD_DIR = os.environ.get("UPLOAD_DIR", "/app/data/uploads")
AUDIO_DIR = os.environ.get("AUDIO_DIR", "/app/data/audio")

app = FastAPI(title="Echo", version="1.0.0", docs_url="/api/docs")


# 🚨 GZip NÃO passa por cima de mídia. Medido: um MP3 de 40.004 bytes saía
# com `content-encoding: gzip` e 40.037 — CRESCIA, porque MP3 já é comprimido.
# Pior que o desperdício de CPU: a resposta 206 de um pedido `Range` também
# vinha gzipada, e é de Range que o <audio> depende para retomar o buffer
# quando a aba volta do segundo plano ou o celular destrava. Aqui a mídia
# passa intacta e o JSON/HTML continua comprimido.
_ROTA_DE_MIDIA = re.compile(r"^/api/(audio/|covers/|documents/[^/]+/(pdf$|pages/|ia/podcast\.mp3$))")


class GZipSemMidia:
    def __init__(self, app, minimum_size: int = 500):
        self.app = app
        self.comprimido = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http" and _ROTA_DE_MIDIA.match(scope.get("path", "")):
            return await self.app(scope, receive, send)
        return await self.comprimido(scope, receive, send)


app.add_middleware(GZipSemMidia, minimum_size=500)

# Servir arquivos estáticos (fontes, JS, CSS)
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.on_event("startup")
async def startup():
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    os.makedirs(AUDIO_DIR, exist_ok=True)
    os.makedirs(COVERS_DIR, exist_ok=True)
    os.makedirs(PAGES_DIR, exist_ok=True)
    init_db()
    os.makedirs(ENTRADA_DIR, exist_ok=True)
    # Documento que ficou no meio do caminho porque o servidor reiniciou
    # (deploy, queda) volta para a fila em vez de ficar «processando» para sempre.
    for doc in list_documents_processing():
        logger.info("RETOMAR %s (%s)", doc["id"], doc.get("status"))
        _agendar(doc["id"])
    _ia_limpar_interrompidos()


# --- Helpers ---

def _extract_token(request: Request) -> tuple[str | None, str]:
    """Extrai token de Authorization header ou cookie. Retorna (token, source)."""
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:].strip(), "header"
    cookie = request.cookies.get("echo_session")
    if cookie:
        return cookie, "cookie"
    return None, "none"


def get_current_user(request: Request) -> dict | None:
    """Resolve sessão via Bearer token (prioridade) ou cookie (fallback)."""
    token, source = _extract_token(request)
    if not token:
        return None
    user = get_user_by_session(token)
    if not user:
        logger.warning("AUTH %s — token inválido via %s (token=%s...)",
                        request.url.path, source, token[:8])
        return None
    return user


# Quando a sessão morre, o cookie tem de morrer junto. Sem isto o navegador
# segue mandando uma credencial que o servidor recusa, e a tela não sabe
# explicar por que nada funciona — o limbo clássico de sessão expirada.
_APAGA_COOKIE = {"set-cookie": "echo_session=; Max-Age=0; Path=/; HttpOnly; SameSite=lax"}


def require_auth(request: Request) -> dict:
    user = get_current_user(request)
    if not user:
        raise HTTPException(401, "Sessão expirada ou inválida", headers=_APAGA_COOKIE)
    return user


def voz_do_usuario(user: dict, pedida: str = "") -> str:
    """Voz a usar: a pedida na chamada, senão a salva na conta, senão a padrão.

    Um lugar só decide isso — se cada rota resolvesse por conta própria, uma
    delas acabaria gerando áudio na voz errada, e o cache guardaria o engano.
    """
    if pedida:
        return voz_valida(pedida)
    return voz_valida(user.get("voice"))


def require_doc(request: Request, doc_id: str) -> tuple[dict, dict]:
    """Exige sessão E propriedade do documento. Retorna (usuário, documento).

    Documento inexistente e documento de outro dono devolvem a MESMA resposta
    (404): se o de outro dono devolvesse 403, dava para varrer ids e descobrir
    quais existem.
    """
    user = require_auth(request)
    doc = get_document_for_user(doc_id, user["id"])
    if not doc:
        raise HTTPException(404, "Documento não encontrado")
    return user, doc


# --- Páginas (sem redirects server-side — JS controla auth) ---
# Headers anti-cache para Cloudflare não cachear HTML dinâmico
_NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache"}

# Mídia autenticada (capa, página PNG, MP3, PDF) — a resposta agora depende de
# QUEM pediu, então nenhuma camada intermediária pode guardar e reentregar.
# Sem isto a Cloudflare cachearia /api/covers/*.png e /pages/*.png pela extensão
# e serviria a capa de um usuário para outro, com a rota já protegida.
_MEDIA_PRIVADA = {"Cache-Control": "private, no-store, max-age=0", "Pragma": "no-cache"}

# O MP3 é o caso à parte: `no-store` proibia até o cache do PRÓPRIO navegador,
# então voltar dez segundos, repetir um trecho ou o <audio> rebuscar dado
# depois de o sistema suspender a aba significava ida nova ao servidor — e se
# a rede oscilasse justo aí (celular saindo do bloqueio), não havia cópia local
# para cair e a leitura parava. `private` mantém o arquivo fora de qualquer
# cache compartilhado (era esse o risco com a Cloudflare); o conteúdo é
# imutável por construção, porque o nome carrega o hash de texto+voz.
_AUDIO_PRIVADO = {"Cache-Control": "private, max-age=86400", "Pragma": "private"}


@app.get("/", response_class=HTMLResponse)
async def landing():
    return FileResponse("static/landing.html", headers=_NO_CACHE)


@app.get("/app", response_class=HTMLResponse)
async def app_page():
    return FileResponse("static/index.html", headers=_NO_CACHE)


@app.get("/login", response_class=HTMLResponse)
async def login_page():
    return FileResponse("static/login.html", headers=_NO_CACHE)


@app.get("/register", response_class=HTMLResponse)
async def register_page():
    return FileResponse("static/register.html", headers=_NO_CACHE)


# --- Health ---

@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "echo", "voice": os.environ.get("TTS_VOICE", "pt-BR-AntonioNeural")}


# =========================================================================
# COMO A MÍDIA SE AUTENTICA  (decisão de projeto — ler antes de mexer)
#
# <img>, <audio> e o PDF.js NÃO conseguem mandar header Authorization: quem
# faz a requisição é o próprio navegador, e src de mídia não aceita header.
# Exigir Bearer nestas rotas quebraria capa, páginas, áudio e PDF de uma vez.
#
# Caminho escolhido: o COOKIE httponly echo_session, que o login já emite.
# Requisição de mesma origem carrega o cookie sozinha — inclusive de dentro de
# <img>/<audio>/PDF.js — então a web funciona sem mudar uma linha de markup, e
# get_current_user já aceita cookie como fonte de sessão.
#
# Por que não URL assinada com expiração: seria um segundo tipo de credencial
# para emitir, expirar e revogar, e ainda assim colocaria um token de acesso
# dentro da URL — que vaza em log de acesso, histórico do navegador, Referer e
# chave de cache de CDN. O cookie httponly não é legível por JS (nem num XSS)
# e não aparece em lugar nenhum disso.
#
# No app mobile não há cookie: lá o Bearer vai por header, porque expo-image e
# react-native-track-player aceitam headers no source/track (ver mobile/src/lib/api.ts).
# =========================================================================


# --- Servir PDF original (para PDF.js client-side) ---

@app.get("/api/documents/{doc_id}/pdf")
async def serve_pdf(doc_id: str, request: Request):
    """Serve o PDF original para renderizacao client-side via PDF.js."""
    _, doc = require_doc(request, doc_id)
    pdf_path = os.path.join(UPLOAD_DIR, doc["filename"])
    if not os.path.exists(pdf_path):
        raise HTTPException(404, "PDF não encontrado")
    return FileResponse(pdf_path, media_type="application/pdf", headers=_MEDIA_PRIVADA)


# --- Busca dentro do documento ---

@app.get("/api/documents/{doc_id}/search")
async def search_document(doc_id: str, request: Request, q: str = Query(..., min_length=2)):
    """Busca texto em todos os chunks do documento."""
    require_doc(request, doc_id)
    chunks = get_chunks(doc_id)
    query = q.lower()
    results = []
    for c in chunks:
        text = c["text_content"]
        lower_text = text.lower()
        idx = lower_text.find(query)
        if idx >= 0:
            # Extrair contexto ao redor
            start = max(0, idx - 40)
            end = min(len(text), idx + len(query) + 40)
            snippet = text[start:end].strip()
            if start > 0:
                snippet = "..." + snippet
            if end < len(text):
                snippet = snippet + "..."
            results.append({
                "chunk_index": c["chunk_index"],
                "page": c["page_number"],
                "snippet": snippet,
                "position": idx,
            })
    return {"results": results, "total": len(results), "query": q}


# --- Covers ---

@app.get("/api/covers/{doc_id}.png")
async def serve_cover(doc_id: str, request: Request):
    require_doc(request, doc_id)
    filepath = os.path.join(COVERS_DIR, f"{doc_id}.png")
    if not os.path.exists(filepath):
        raise HTTPException(404, "Capa não encontrada")
    return FileResponse(filepath, media_type="image/png", headers=_MEDIA_PRIVADA)


@app.get("/api/documents/{doc_id}/pages/{page_num}.png")
async def serve_page(doc_id: str, page_num: int, request: Request):
    """Renderiza e serve uma página do PDF como PNG (com cache)."""
    _, doc = require_doc(request, doc_id)

    # Cache por doc_id + page
    page_dir = os.path.join(PAGES_DIR, doc_id)
    os.makedirs(page_dir, exist_ok=True)
    page_path = os.path.join(page_dir, f"{page_num}.png")

    if not os.path.exists(page_path):
        pdf_path = os.path.join(UPLOAD_DIR, doc["filename"])
        if not os.path.exists(pdf_path):
            raise HTTPException(404, "PDF não encontrado")
        ok = await run_in_threadpool(render_page, pdf_path, page_num, page_path)
        if not ok:
            raise HTTPException(404, "Página inválida")

    return FileResponse(page_path, media_type="image/png", headers=_MEDIA_PRIVADA)


# --- TOC ---

@app.get("/api/documents/{doc_id}/toc")
async def get_document_toc(doc_id: str, request: Request):
    """Retorna Table of Contents do PDF."""
    _, doc = require_doc(request, doc_id)
    pdf_path = os.path.join(UPLOAD_DIR, doc["filename"])
    if not os.path.exists(pdf_path):
        return {"toc": []}
    toc = await run_in_threadpool(get_toc, pdf_path)
    return {"toc": toc, "total_pages": doc["total_pages"]}


# --- Word positions (para highlight no PDF) ---

@app.get("/api/documents/{doc_id}/pages/{page_num}/words")
async def get_page_words(doc_id: str, page_num: int, request: Request):
    """Retorna todas as palavras da página com posições relativas (0-1)."""
    _, doc = require_doc(request, doc_id)
    pdf_path = os.path.join(UPLOAD_DIR, doc["filename"])
    if not os.path.exists(pdf_path):
        return {"words": []}
    words = await run_in_threadpool(get_word_positions_on_page, pdf_path, page_num)
    return {"words": words, "page": page_num}


# --- Auth ---

class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str
    codigo: str = ""


# Cadastro FECHADO por padrão: sem a env, ninguém abre conta nova. Antes
# qualquer pessoa criava conta aqui e gastava disco e CPU com upload e TTS.
# Isto não afeta quem já tem conta — login segue igual.
#   ECHO_CADASTRO=fechado (padrão) | convite | aberto
#   ECHO_CONVITE_CODIGO=<código>   (obrigatório no modo convite)
def modo_cadastro() -> str:
    modo = (os.environ.get("ECHO_CADASTRO", "fechado") or "fechado").strip().lower()
    return modo if modo in ("fechado", "convite", "aberto") else "fechado"


def _conferir_cadastro(codigo: str):
    modo = modo_cadastro()
    if modo == "aberto":
        return
    if modo == "convite":
        esperado = os.environ.get("ECHO_CONVITE_CODIGO", "")
        if esperado and secrets_compare(codigo, esperado):
            return
        raise HTTPException(403, "Código de convite inválido.")
    raise HTTPException(
        403,
        "O cadastro está fechado no momento. Se você já tem conta, é só entrar.",
    )


class LoginRequest(BaseModel):
    email: str
    password: str


def _set_session_cookie(request: Request, response: Response, token: str):
    """Cookie de sessão — é ele que autentica <img>, <audio> e o PDF.js.

    Secure só quando a requisição chegou por https: em desenvolvimento (http)
    um cookie Secure simplesmente não seria guardado pelo navegador.
    """
    response.set_cookie(
        "echo_session", token,
        httponly=True, samesite="lax", path="/",
        secure=request.url.scheme == "https",
        max_age=30 * 24 * 3600,
    )


@app.get("/api/auth/cadastro-status")
async def cadastro_status():
    """A tela de cadastro pergunta isto antes de desenhar o formulário.

    Quem chega ali com o cadastro fechado merece uma frase explicando, não um
    403 seco depois de digitar nome, e-mail e senha.
    """
    modo = modo_cadastro()
    return {
        "modo": modo,
        "aberto": modo in ("aberto", "convite"),
        "exige_codigo": modo == "convite",
        "mensagem": {
            "fechado": "O cadastro está fechado no momento. Se você já tem conta, é só entrar.",
            "convite": "O cadastro é por convite. Informe o código que você recebeu.",
            "aberto": "",
        }[modo],
    }


@app.post("/api/auth/register")
async def register(body: RegisterRequest, request: Request, response: Response):
    _conferir_cadastro(body.codigo)
    if len(body.password) < 6:
        raise HTTPException(400, "Senha deve ter pelo menos 6 caracteres")
    if not body.name.strip():
        raise HTTPException(400, "Nome é obrigatório")

    # Cadastro NÃO sobrescreve conta existente. Antes chamava
    # create_or_update_user: quem soubesse o e-mail de alguém "se cadastrava"
    # de novo, trocava a senha da vítima e entrava na conta dela — o que
    # anularia qualquer separação por dono feita aqui.
    user_id = create_user(body.name.strip(), body.email, body.password)
    if not user_id:
        raise HTTPException(409, "Este email já tem conta. Faça login.")
    token = create_session(user_id)
    _set_session_cookie(request, response, token)
    logger.info("REGISTER %s user=%s token=%s...", body.email, user_id, token[:8])
    return {"ok": True, "name": body.name.strip(), "new_user": True, "token": token}


@app.post("/api/auth/login")
async def login(body: LoginRequest, request: Request, response: Response):
    logger.info("LOGIN %s", body.email)
    user = authenticate_user(body.email, body.password)
    if not user:
        raise HTTPException(401, "Email ou senha incorretos")

    token = create_session(user["id"])
    _set_session_cookie(request, response, token)
    logger.info("LOGIN OK %s token=%s...", body.email, token[:8])
    return {"ok": True, "name": user["name"], "token": token}


@app.post("/api/auth/session-cookie")
async def refresh_session_cookie(request: Request, response: Response):
    """Reemite o cookie da sessão que o Bearer já provou ser válida.

    Quem logou antes desta correção tem o token no localStorage mas pode estar
    sem o cookie (expirado ou nunca gravado). Como agora é o cookie que
    autentica a mídia, o app chama isto no boot e a capa/áudio voltam a
    carregar sem obrigar ninguém a deslogar.
    """
    user = require_auth(request)
    token, _ = _extract_token(request)
    _set_session_cookie(request, response, token)
    return {"ok": True, "name": user["name"]}


@app.get("/api/auth/me")
async def me(request: Request):
    user = require_auth(request)
    return {"id": user["id"], "name": user["name"], "email": user["email"],
            "voice": voz_do_usuario(user)}


@app.post("/api/auth/logout")
async def logout(request: Request, response: Response):
    token, source = _extract_token(request)
    if token:
        delete_session(token)
    response.delete_cookie("echo_session", path="/")
    logger.info("LOGOUT via %s", source)
    return {"ok": True}


class AdminRequest(BaseModel):
    admin_key: str
    action: str = "status"  # status | reset_password | list_users
    email: str = ""
    new_password: str = ""


@app.post("/api/admin")
async def admin_endpoint(body: AdminRequest):
    """Endpoint admin para debug e manutenção.

    A chave sai da env ECHO_ADMIN_KEY. Sem a env o endpoint fica desligado —
    antes havia uma chave fixa no código-fonte, e quem lesse o repositório
    trocava a senha de qualquer usuário.
    """
    admin_key = os.environ.get("ECHO_ADMIN_KEY", "")
    if not admin_key:
        logger.warning("ADMIN chamado com ECHO_ADMIN_KEY ausente — endpoint desligado")
        raise HTTPException(404, "Não encontrado")
    if not secrets_compare(body.admin_key, admin_key):
        raise HTTPException(403, "Acesso negado")

    if body.action == "list_users":
        users = list_users()
        logger.info("Admin: list_users — %d usuários", len(users))
        return {"users": users, "total": len(users)}

    if body.action == "reset_password":
        if not body.email or len(body.new_password) < 6:
            raise HTTPException(400, "Email e senha (min 6 chars) obrigatórios")
        ok = reset_user_password(body.email, body.new_password)
        if not ok:
            raise HTTPException(404, "Usuário não encontrado")
        logger.info("Admin: senha resetada para %s", body.email)
        return {"ok": True, "message": "Senha atualizada"}

    # Default: status
    from src.database import DB_PATH
    db_exists = os.path.exists(DB_PATH)
    db_size = os.path.getsize(DB_PATH) if db_exists else 0
    users = list_users()
    return {
        "status": "ok",
        "db_path": DB_PATH,
        "db_exists": db_exists,
        "db_size_kb": round(db_size / 1024, 1),
        "total_users": len(users),
        "users": [{"id": u["id"], "email": u["email"]} for u in users],
    }


def secrets_compare(a: str, b: str) -> bool:
    """Comparação em tempo constante (não vaza o prefixo certo pelo tempo)."""
    import hmac
    return hmac.compare_digest(a or "", b or "")


# =========================================================================
# ENTRADA DE DOCUMENTOS  (ler antes de mexer)
#
# Tudo o que entra vira PDF (`src/importar.py`) e segue o caminho de sempre.
# O trabalho acontece em SEGUNDO PLANO, por três motivos medidos/conhecidos:
#   1. OCR de um livro fotografado leva minutos (≈3–6 s por página).
#   2. A Cloudflare corta qualquer pedido em 100 s.
#   3. Baixar um link depende de um site de fora, que pode demorar.
# O documento nasce «processando», a tela acompanha pelo `progresso_*`, e
# termina «pronto» (ou «erro», com a frase do motivo). Os arquivos enviados
# ficam em `uploads/entrada/<id>/` até o fim — se o servidor reiniciar no
# meio, o `startup` retoma de onde estava em vez de deixar o livro preso.
#
# 🚨 UM OCR POR VEZ no servidor inteiro (`_vaga_ocr`). O servidor é
# compartilhado e opera perto do teto; o Tesseract usa um núcleo cheio. Um
# PDF comum (com texto) NÃO entra nessa fila — senão esperaria o livro
# fotografado de outra pessoa terminar.
# =========================================================================

ENTRADA_DIR = os.environ.get("ENTRADA_DIR", os.path.join(UPLOAD_DIR, "entrada"))
LIMITE_ARQUIVO = 100 * 1024 * 1024
LIMITE_ENVIO = 300 * 1024 * 1024
LIMITE_FOTOS = 500
LIMITE_TEXTO = 3_000_000  # caracteres — ~3 livros inteiros

_processando: set[str] = set()
_vaga_ocr = asyncio.Semaphore(1)


def _nome_seguro_em_disco(nome_original: str = "") -> str:
    """Nome de arquivo gerado pelo servidor, nunca o enviado pelo cliente.

    Dois motivos: (1) o nome vinha do multipart e ia direto para os.path.join —
    um "../../algo.pdf" escreveria fora de UPLOAD_DIR; (2) duas pessoas
    subindo "livro.pdf" gravavam por cima uma da outra, e apagar o documento
    de uma apagava o PDF da outra. Hoje o arquivo guardado é sempre o PDF
    convertido, então a extensão é sempre .pdf.
    """
    return f"{uuid.uuid4().hex}.pdf"


def _pasta_entrada(doc_id: str) -> str:
    return os.path.join(ENTRADA_DIR, doc_id)


def _hoje_brasilia() -> str:
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) - timedelta(hours=3)).strftime("%d/%m/%Y")


async def _ler_envio(arquivos: list[UploadFile]) -> list[tuple[str, bytes]]:
    lidos, total = [], 0
    if len(arquivos) > LIMITE_FOTOS:
        raise HTTPException(400, f"Envie no máximo {LIMITE_FOTOS} arquivos de uma vez.")
    for arq in arquivos:
        dados = await arq.read()
        if len(dados) > LIMITE_ARQUIVO:
            raise HTTPException(400, f"«{Path(arq.filename or '').name}» passa de 100 MB, o limite por arquivo.")
        total += len(dados)
        if total > LIMITE_ENVIO:
            raise HTTPException(400, "O envio passa de 300 MB. Divida em partes menores.")
        lidos.append((Path(arq.filename or "arquivo").name, dados))
    if not lidos:
        raise HTTPException(400, "Nenhum arquivo enviado.")
    return lidos


def _validar_envio(arquivos: list[tuple[str, bytes]]) -> list[str]:
    """Confere o formato AGORA, para o erro aparecer na hora e não depois."""
    try:
        tipos = [detectar_tipo(nome, dados) for nome, dados in arquivos]
    except ImportacaoRecusada as e:
        raise HTTPException(400, str(e)) from e
    if len(tipos) > 1 and any(t != "imagem" for t in tipos):
        raise HTTPException(400, "Para enviar vários arquivos de uma vez, todos precisam ser fotos. "
                                 "Livros e documentos vão um por vez.")
    if "imagem" in tipos and not ocr_disponivel():
        raise HTTPException(503, "A leitura de fotos ainda não está ligada no servidor.")
    return tipos


def _gravar_entrada(doc_id: str, meta: dict, arquivos: list[tuple[str, bytes]] = ()) -> None:
    pasta = _pasta_entrada(doc_id)
    os.makedirs(pasta, exist_ok=True)
    nomes = []
    for i, (nome, dados) in enumerate(arquivos):
        destino = f"{i:04d}.bin"
        with open(os.path.join(pasta, destino), "wb") as f:
            f.write(dados)
        nomes.append({"arquivo": destino, "nome": nome})
    meta = {**meta, "arquivos": nomes}
    with open(os.path.join(pasta, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False)


def _ler_entrada(doc_id: str) -> tuple[dict, list[tuple[str, bytes]]]:
    pasta = _pasta_entrada(doc_id)
    with open(os.path.join(pasta, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    arquivos = []
    for item in meta.get("arquivos", []):
        with open(os.path.join(pasta, item["arquivo"]), "rb") as f:
            arquivos.append((item["nome"], f.read()))
    return meta, arquivos


def _resumo_documento(doc: dict) -> dict:
    return {
        "id": doc["id"], "title": doc["title"], "status": doc.get("status") or "pronto",
        "status_detalhe": doc.get("status_detalhe") or "", "origem": doc.get("origem") or "pdf",
        "progresso_atual": doc.get("progresso_atual") or 0, "progresso_total": doc.get("progresso_total") or 0,
        "total_pages": doc.get("total_pages") or 0, "total_chunks": doc.get("total_chunks") or 0,
        "file_size": doc.get("file_size") or 0,
    }


def _criar_e_agendar(user: dict, titulo: str, origem: str, meta: dict,
                     arquivos: list[tuple[str, bytes]] = ()) -> dict:
    doc_id = create_document(
        user_id=user["id"], title=titulo[:200] or "Sem título", filename=_nome_seguro_em_disco(),
        total_pages=0, total_chunks=0, file_size=sum(len(d) for _, d in arquivos),
        status="processando", origem=origem, status_detalhe="Na fila",
    )
    _gravar_entrada(doc_id, {**meta, "modo": "novo", "voz": voz_do_usuario(user)}, arquivos)
    _agendar(doc_id)
    logger.info("ENTRADA %s — user=%s origem=%s arquivos=%d", doc_id, user["id"], origem, len(arquivos))
    return _resumo_documento(get_document(doc_id))


@app.post("/api/documents")
async def upload_document(
    request: Request,
    file: UploadFile | None = File(None),
    files: list[UploadFile] | None = File(None),
    titulo: str = Form(""),
):
    """Envia um documento: PDF, foto(s), EPUB, Word, texto ou HTML.

    Várias fotos de uma vez viram UM documento, na ordem enviada.
    """
    user = require_auth(request)
    arquivos = await _ler_envio([f for f in ([file] if file else []) + (files or []) if f is not None])
    tipos = _validar_envio(arquivos)
    if tipos[0] == "imagem":
        provisorio = titulo.strip() or f"Fotos de {_hoje_brasilia()}"
        origem = "foto"
    else:
        provisorio = titulo.strip() or _titulo_do_nome(arquivos[0][0])
        origem = {"pdf": "pdf", "epub": "epub", "docx": "docx", "html": "web", "texto": "texto"}.get(
            tipos[0], "ebook")
    return _criar_e_agendar(user, provisorio, origem,
                            {"tipo": "arquivos", "titulo": titulo.strip()}, arquivos)


class LinkRequest(BaseModel):
    url: str
    titulo: str = ""


@app.post("/api/documents/link")
async def import_link(body: LinkRequest, request: Request):
    """Página da web, ou arquivo no Google Drive/Docs, OneDrive ou Dropbox."""
    user = require_auth(request)
    url = body.url.strip()
    if not re.match(r"^https?://[^\s/]+\.[^\s]+", url, re.I):
        raise HTTPException(400, "Cole um link completo, começando com https://")
    provisorio = body.titulo.strip() or _titulo_do_nome(url)
    return _criar_e_agendar(user, provisorio, "link", {"tipo": "link", "url": url, "titulo": body.titulo.strip()})


class TextoRequest(BaseModel):
    texto: str
    titulo: str = ""


@app.post("/api/documents/texto")
async def import_text(body: TextoRequest, request: Request):
    """Texto colado — vira documento com a mesma leitura de um livro."""
    user = require_auth(request)
    texto = body.texto.strip()
    if len(texto) < 2:
        raise HTTPException(400, "O texto está vazio.")
    if len(texto) > LIMITE_TEXTO:
        raise HTTPException(400, "Texto longo demais para colar. Envie como arquivo.")
    provisorio = body.titulo.strip() or texto.split("\n", 1)[0].strip()[:80] or "Texto colado"
    return _criar_e_agendar(user, provisorio, "texto", {"tipo": "texto", "titulo": body.titulo.strip()},
                            [("texto.txt", texto.encode("utf-8"))])


@app.post("/api/documents/{doc_id}/paginas")
async def add_pages(doc_id: str, request: Request, files: list[UploadFile] = File(...)):
    """Acrescenta páginas NO FIM de um documento (fotos do capítulo de hoje).

    O livro continua aberto para leitura enquanto as páginas novas são lidas.
    """
    user, doc = require_doc(request, doc_id)
    if doc.get("status") in ("processando", "acrescentando"):
        raise HTTPException(409, "Este documento ainda está sendo preparado. Espere terminar.")
    if doc.get("status") == "erro":
        raise HTTPException(409, "Este documento deu erro ao ser preparado. Tente de novo ou remova.")
    arquivos = await _ler_envio(files)
    tipos = _validar_envio(arquivos)
    if any(t not in ("imagem", "pdf") for t in tipos):
        raise HTTPException(400, "Para acrescentar páginas, envie fotos ou um PDF.")
    set_document_status(doc_id, "acrescentando", "Na fila", 0, 0)
    _gravar_entrada(doc_id, {"tipo": "arquivos", "modo": "acrescentar", "voz": voz_do_usuario(user)}, arquivos)
    _agendar(doc_id)
    return _resumo_documento(get_document(doc_id))


class TituloRequest(BaseModel):
    title: str


@app.put("/api/documents/{doc_id}")
async def rename(doc_id: str, body: TituloRequest, request: Request):
    _, doc = require_doc(request, doc_id)
    titulo = body.title.strip()
    if not titulo:
        raise HTTPException(400, "O nome não pode ficar vazio.")
    rename_document(doc_id, titulo[:200])
    return _resumo_documento(get_document(doc_id))


@app.post("/api/documents/{doc_id}/tentar-de-novo")
async def retry(doc_id: str, request: Request):
    _, doc = require_doc(request, doc_id)
    if doc.get("status") != "erro":
        raise HTTPException(409, "Este documento não está com erro.")
    if not os.path.exists(os.path.join(_pasta_entrada(doc_id), "meta.json")):
        raise HTTPException(410, "O arquivo original não está mais guardado. Remova e envie de novo.")
    set_document_status(doc_id, "processando", "Na fila", 0, 0)
    _agendar(doc_id)
    return _resumo_documento(get_document(doc_id))


def _agendar(doc_id: str) -> None:
    if doc_id not in _processando:
        asyncio.create_task(_processar(doc_id))


def _precisa_ocr(arquivos: list[tuple[str, bytes]]) -> bool:
    import pymupdf
    for nome, dados in arquivos:
        tipo = detectar_tipo(nome, dados)
        if tipo == "imagem":
            return True
        if tipo == "pdf":
            try:
                if paginas_sem_texto(pymupdf.open("pdf", dados)):
                    return True
            except Exception:
                return False
    return False


def _gravar_atomico(caminho: str, dados: bytes) -> None:
    temporario = caminho + ".tmp"
    with open(temporario, "wb") as f:
        f.write(dados)
    os.replace(temporario, caminho)


def _titulo_da_primeira_linha(pages: list[dict]) -> str:
    """Para fotos sem título: a primeira linha legível da primeira página."""
    for page in pages[:2]:
        for linha in page["text"].split("\n"):
            linha = linha.strip(" .-–—:")
            letras = sum(c.isalpha() for c in linha)
            if 4 <= len(linha) <= 70 and letras / max(1, len(linha)) > 0.7:
                return linha[:1].upper() + linha[1:].lower() if linha.isupper() else linha
    return ""


async def _processar(doc_id: str) -> None:
    if doc_id in _processando:
        return
    _processando.add(doc_id)
    doc = get_document(doc_id)
    modo = "novo"
    try:
        if not doc:
            shutil.rmtree(_pasta_entrada(doc_id), ignore_errors=True)
            return
        try:
            meta, arquivos = _ler_entrada(doc_id)
        except FileNotFoundError:
            set_document_status(doc_id, "erro", "O arquivo enviado se perdeu. Remova e envie de novo.", 0, 0)
            return
        modo = meta.get("modo", "novo")
        estado = "acrescentando" if modo == "acrescentar" else "processando"

        def avisar(texto: str, atual: int = 0, total: int = 0):
            set_document_status(doc_id, estado, texto, atual, total)

        def ao_progredir(feito: int, total: int):
            avisar(f"Lendo as páginas: {feito} de {total}", feito, total)

        # 1. Obter os bytes
        if meta.get("tipo") == "link":
            avisar("Baixando o link")
            nome, dados, _ = await run_in_threadpool(baixar, meta["url"])
            arquivos = [(nome, dados)]

        # 2. Converter para PDF — o OCR entra na fila de um por vez
        if await run_in_threadpool(_precisa_ocr, arquivos):
            if _vaga_ocr.locked():
                avisar("Na fila: outro documento está sendo lido")
            async with _vaga_ocr:
                avisar("Lendo as páginas", 0, 0)
                convertido = await run_in_threadpool(converter, arquivos, ao_progredir)
        else:
            avisar("Preparando o documento")
            if meta.get("tipo") == "texto":
                texto = arquivos[0][1].decode("utf-8")
                convertido = await run_in_threadpool(texto_para_pdf, texto, meta.get("titulo", ""),
                                                     bool(meta.get("titulo")))
            else:
                convertido = await run_in_threadpool(converter, arquivos, None)

        if not get_document(doc_id):  # removido enquanto processava
            return
        caminho = os.path.join(UPLOAD_DIR, doc["filename"])

        # 3. Gravar (novo) ou acrescentar no fim (acrescentar)
        if modo == "acrescentar":
            with open(caminho, "rb") as f:
                atual = f.read()
            pdf, antes = await run_in_threadpool(acrescentar_paginas, atual, convertido)
        else:
            pdf, antes = convertido.pdf, 0
        _gravar_atomico(caminho, pdf)

        # 4. Texto → trechos
        avisar("Separando o texto em trechos")
        pages = await run_in_threadpool(extract_text_from_pdf, caminho)
        info = await run_in_threadpool(get_pdf_info, caminho)
        novas = [p for p in pages if p["page"] > antes]
        try:
            sumario = await run_in_threadpool(get_toc, caminho)
        except Exception:
            sumario = []
        chunks = await run_in_threadpool(chunk_pages, novas, 1200, sumario)

        if modo == "acrescentar":
            if not chunks:
                # Volta o livro ao que era: as páginas novas não tinham texto.
                _gravar_atomico(caminho, atual)
                finish_document(doc_id, total_pages=doc["total_pages"], total_chunks=doc["total_chunks"],
                                file_size=len(atual),
                                detalhe="Não encontrei texto nas páginas novas. Fotografe com mais luz e a página "
                                        "inteira no quadro.")
                return
            inicio = next_chunk_index(doc_id)
            for c in chunks:
                save_chunk(doc_id, inicio + c["chunk_index"], c["page_number"], c["text"])
            delete_ia_resultados(doc_id)  # o livro mudou: resumo e quiz antigos não valem para o todo
            finish_document(doc_id, total_pages=info["total_pages"], total_chunks=inicio + len(chunks),
                            file_size=len(pdf))
        else:
            if not chunks:
                os.remove(caminho)
                raise ImportacaoRecusada(
                    "Não encontrei texto para ler." + (
                        " Fotografe com mais luz, a página inteira no quadro e o celular paralelo à folha."
                        if convertido.origem in ("foto", "pdf_escaneado") else ""))
            for c in chunks:
                save_chunk(doc_id, c["chunk_index"], c["page_number"], c["text"])
            cover_path = os.path.join(COVERS_DIR, f"{doc_id}.png")
            await run_in_threadpool(extract_cover, caminho, cover_path)
            titulo = meta.get("titulo") or convertido.titulo or info["title"]
            if not titulo and convertido.origem == "foto":
                titulo = _titulo_da_primeira_linha(pages)
            finish_document(doc_id, title=titulo or None, total_pages=info["total_pages"],
                            total_chunks=len(chunks), file_size=len(pdf), autor=convertido.autor,
                            origem=convertido.origem,
                            detalhe=" ".join(convertido.avisos))

        shutil.rmtree(_pasta_entrada(doc_id), ignore_errors=True)
        logger.info("PROCESSADO %s — modo=%s origem=%s trechos=%d ocr=%d", doc_id, modo, convertido.origem,
                    len(chunks), convertido.paginas_ocr)
        asyncio.create_task(_pregenerate_all_audio(doc_id, meta.get("voz", "")))
    except ImportacaoRecusada as e:
        _falhou(doc_id, modo, doc, str(e))
    except Exception:
        logger.exception("PROCESSAR %s falhou", doc_id)
        _falhou(doc_id, modo, doc, "Algo deu errado ao preparar este documento. Tente de novo.")
    finally:
        _processando.discard(doc_id)


def _falhou(doc_id: str, modo: str, doc: dict | None, frase: str) -> None:
    if not doc or not get_document(doc_id):
        return
    if modo == "acrescentar":
        # O livro continua inteiro e legível; só as páginas novas não entraram.
        finish_document(doc_id, total_pages=doc["total_pages"], total_chunks=doc["total_chunks"],
                        file_size=doc["file_size"], detalhe=f"As páginas novas não entraram: {frase}")
        shutil.rmtree(_pasta_entrada(doc_id), ignore_errors=True)
    else:
        set_document_status(doc_id, "erro", frase, 0, 0)


# Uma pré-geração por documento. Sem isto, cada abertura enfileirava outra
# volta inteira sobre os mesmos trechos — e, como `ready` nunca subia (o bug
# abaixo), isso acontecia SEMPRE, com várias voltas simultâneas concorrendo
# pelos mesmos arquivos.
_pregeracao_em_curso: set[str] = set()


async def _pregenerate_all_audio(doc_id: str, voice: str = ""):
    """Pré-gera áudio de todos os chunks em background, na voz escolhida."""
    if doc_id in _pregeracao_em_curso:
        return
    _pregeracao_em_curso.add(doc_id)
    try:
        chunks = get_chunks(doc_id)
        for chunk in chunks:
            try:
                r = await generate_audio(chunk["text_content"], chunk["id"], voice=voice or None)
                # 🚨 O MP3 ia para o disco e o banco NUNCA ficava sabendo:
                # `audio_path` seguia NULL, `audio_ready` seguia 0 de N para
                # sempre (a barra do app não andava), e o `if ready == 0` da
                # rota de detalhe disparava a pré-geração inteira DE NOVO a
                # cada abertura do documento.
                palavras = len(chunk["text_content"].split())
                update_chunk_audio(chunk["id"], r["path"], int(palavras / 150 * 60000))
            except Exception as e:
                logger.warning("PREGERACAO %s trecho %s falhou: %s", doc_id, chunk["id"], e)
    finally:
        _pregeracao_em_curso.discard(doc_id)


# --- Listar documentos ---

@app.get("/api/documents")
async def get_documents(request: Request, estado: str = Query(default="prontos")):
    """Biblioteca. Por padrão, só os documentos PRONTOS para ler.

    🚨 O app do iPhone já publicado não conhece «processando» nem «erro»:
    abriria um livro de zero páginas. Quem sabe mostrar o andamento (a web,
    e o app novo) pede `?estado=todos`.
    """
    user = require_auth(request)
    docs = list_documents(user["id"])
    if estado != "todos":
        docs = [d for d in docs if (d.get("status") or "pronto") == "pronto"]
    return {"documents": docs}


# --- Detalhes do documento ---

@app.get("/api/documents/{doc_id}")
async def get_document_detail(doc_id: str, request: Request):
    user, doc = require_doc(request, doc_id)

    chunks = get_chunks(doc_id)
    progress = get_progress(user["id"], doc_id)

    # Contar chunks com áudio pronto
    ready = sum(1 for c in chunks if c["audio_path"])

    # Se nenhum chunk tem áudio, disparar pré-geração (só de documento pronto:
    # o que ainda está «processando» não tem trecho nenhum para gerar)
    if ready == 0 and chunks:
        asyncio.create_task(_pregenerate_all_audio(doc_id, voz_do_usuario(user)))

    return {
        "document": doc,
        "chunks": [
            {
                "index": c["chunk_index"],
                "page": c["page_number"],
                "text": c["text_content"][:200] + "...",
                "has_audio": bool(c["audio_path"]),
                "duration_ms": c.get("duration_ms") or 0,
            }
            for c in chunks
        ],
        "progress": progress,
        "audio_ready": ready,
        "audio_total": len(chunks),
    }


# --- Deletar documento ---

@app.delete("/api/documents/{doc_id}")
async def remove_document(doc_id: str, request: Request):
    user, doc = require_doc(request, doc_id)

    # Remover o áudio de TODAS as vozes já geradas para este documento.
    # chunks.audio_path guarda só o último gerado; como o nome do arquivo é
    # {chunk_id}_{hash-que-inclui-a-voz}, apagar só o registrado deixaria os
    # MP3 das outras vozes órfãos no disco para sempre.
    chunks = get_chunks(doc_id)
    for c in chunks:
        for arquivo in glob.glob(os.path.join(AUDIO_DIR, f"{c['id']}_*")):
            try:
                os.remove(arquivo)
            except OSError:
                pass
        if c["audio_path"] and os.path.exists(c["audio_path"]):
            os.remove(c["audio_path"])

    # Remover PDF — só se nenhum outro documento apontar para o mesmo arquivo
    # (uploads antigos usavam o nome original e podiam colidir entre pessoas)
    pdf_path = os.path.join(UPLOAD_DIR, doc["filename"])
    if os.path.exists(pdf_path):
        if count_documents_with_filename(doc["filename"], doc_id) == 0:
            os.remove(pdf_path)
        else:
            logger.warning("DELETE %s — PDF %s preservado: outro documento usa o mesmo arquivo",
                           doc_id, doc["filename"])

    # Remover cover
    cover_path = os.path.join(COVERS_DIR, f"{doc_id}.png")
    if os.path.exists(cover_path):
        os.remove(cover_path)

    # Remover pages renderizadas
    page_dir = os.path.join(PAGES_DIR, doc_id)
    if os.path.exists(page_dir):
        shutil.rmtree(page_dir, ignore_errors=True)

    # Arquivos enviados que ainda esperavam processamento (ou deram erro)
    shutil.rmtree(_pasta_entrada(doc_id), ignore_errors=True)

    # Podcasts gerados pela IA
    for podcast in Path(AUDIO_DIR).glob(f"podcast_{doc_id}_*.mp3"):
        podcast.unlink(missing_ok=True)

    delete_document(doc_id)
    logger.info("DELETE %s por user=%s", doc_id, user["id"])
    return {"ok": True}


# =========================================================================
# ÂNCORA DO CLIQUE  (ler antes de mexer)
#
# O clique na página descobre QUAL PALAVRA foi tocada pela posição, e precisa
# saber onde essa palavra cai dentro do trecho para mandar a voz começar ali.
# Isso era feito procurando o TEXTO das palavras vizinhas dentro do trecho —
# busca difusa, que erra quando a página tem cabeçalho, número ou aspa curva.
#
# Não é mais preciso procurar: depois que a extração do texto e a lista de
# posições passaram a usar a MESMA peneira, as duas são a mesma sequência.
# MEDIDO no acervo: 1.002 de 1.002 palavras no mesmo índice, em 9 páginas.
# Então o índice da palavra na página JÁ É o índice dentro do trecho — só
# falta descontar os trechos que vieram antes dela na mesma página.
# =========================================================================

def _palavras_antes_do_trecho(doc_id: str, chunk: dict) -> int:
    """Quantas palavras da página vêm antes deste trecho."""
    antes = 0
    for outro in get_chunks(doc_id):
        if outro["page_number"] != chunk["page_number"]:
            continue
        if outro["chunk_index"] >= chunk["chunk_index"]:
            continue
        antes += len(outro["text_content"].split())
    return antes


# --- Gerar áudio de um chunk ---

@app.post("/api/documents/{doc_id}/chunks/{chunk_index}/audio")
async def generate_chunk_audio(
    doc_id: str,
    chunk_index: int,
    request: Request,
    rate: str = Query(default="+0%", description="Velocidade: -50% a +100%"),
    pitch: str = Query(default="+0Hz", description="Tom: -50Hz a +50Hz"),
    voice: str = Query(default="", description="Voz (ex: pt-BR-AntonioNeural)"),
):
    user, _ = require_doc(request, doc_id)
    chunk = get_chunk(doc_id, chunk_index)
    if not chunk:
        raise HTTPException(404, "Chunk não encontrado")

    usada = voz_do_usuario(user, voice)
    result = await generate_audio(chunk["text_content"], chunk["id"], rate=rate, pitch=pitch, voice=usada)

    if not result["cached"]:
        # Estimar duração (~150 palavras/min para pt-BR)
        word_count = len(chunk["text_content"].split())
        duration_ms = int((word_count / 150) * 60 * 1000)
        update_chunk_audio(chunk["id"], result["path"], duration_ms)

    # Carregar boundaries inline (evita request extra)
    import json as _json
    boundaries = []
    boundaries_path = os.path.join(AUDIO_DIR, result["boundaries_file"])
    if os.path.exists(boundaries_path):
        with open(boundaries_path, "r", encoding="utf-8") as f:
            boundaries = _json.load(f)

    return {
        "audio_url": f"/api/audio/{result['filename']}",
        "boundaries": boundaries,
        "text": chunk["text_content"],
        "cached": result["cached"],
        "chunk_index": chunk_index,
        "page": chunk["page_number"],
        "voice": usada,
        # Âncora do clique: quantas palavras da página vêm antes deste trecho.
        "word_offset": _palavras_antes_do_trecho(doc_id, chunk),
    }


# --- Stream áudio (gerar e enviar em tempo real) ---

@app.get("/api/documents/{doc_id}/chunks/{chunk_index}/stream")
async def stream_chunk_audio(
    doc_id: str,
    chunk_index: int,
    request: Request,
    rate: str = Query(default="+0%"),
    pitch: str = Query(default="+0Hz"),
):
    user, _ = require_doc(request, doc_id)
    chunk = get_chunk(doc_id, chunk_index)
    if not chunk:
        raise HTTPException(404, "Chunk não encontrado")

    return StreamingResponse(
        generate_audio_stream(chunk["text_content"], rate=rate, pitch=pitch,
                              voice=voz_do_usuario(user)),
        media_type="audio/mpeg",
        headers={
            "Content-Disposition": f"inline; filename=chunk_{chunk_index}.mp3",
            **_MEDIA_PRIVADA,
        },
    )


# --- Servir arquivo de áudio ---

_NOME_AUDIO = re.compile(r"^([0-9a-f]{8})_[0-9a-f]{12}\.(mp3|json)$")


@app.get("/api/audio/{filename}")
async def serve_audio(filename: str, request: Request):
    """Serve o MP3/boundaries de um chunk — só para o dono do documento.

    O arquivo se chama {chunk_id}_{hash}.mp3, então o chunk_id no nome é o que
    liga o arquivo ao documento e ao dono. Sem essa checagem qualquer pessoa
    logada leria o áudio do livro de qualquer outra, mesmo com as demais rotas
    fechadas — e o nome do arquivo vem da URL, o que também abriria caminho
    para sair do diretório de áudio.
    """
    user = require_auth(request)

    m = _NOME_AUDIO.match(filename)
    if not m:
        raise HTTPException(404, "Arquivo não encontrado")

    dono = get_chunk_owner(m.group(1))
    if dono != user["id"]:
        raise HTTPException(404, "Arquivo não encontrado")

    filepath = os.path.join(AUDIO_DIR, filename)
    if not os.path.exists(filepath):
        raise HTTPException(404, "Arquivo não encontrado")
    media = "application/json" if filename.endswith(".json") else "audio/mpeg"
    return FileResponse(filepath, media_type=media, headers=_AUDIO_PRIVADO)


# --- Obter texto de um chunk (para highlight) ---

@app.get("/api/documents/{doc_id}/chunks/{chunk_index}/text")
async def get_chunk_text(doc_id: str, chunk_index: int, request: Request):
    require_doc(request, doc_id)
    chunk = get_chunk(doc_id, chunk_index)
    if not chunk:
        raise HTTPException(404, "Chunk não encontrado")
    return {"text": chunk["text_content"], "page": chunk["page_number"],
            "word_offset": _palavras_antes_do_trecho(doc_id, chunk)}


# --- Atualizar progresso ---

@app.put("/api/documents/{doc_id}/progress")
async def save_progress(doc_id: str, request: Request,
                        current_chunk: int = Query(...), position_ms: int = Query(default=0)):
    user, _ = require_doc(request, doc_id)
    update_progress(user["id"], doc_id, current_chunk, position_ms)
    return {"ok": True}


# --- Listar vozes disponíveis ---

class VozRequest(BaseModel):
    voice: str


@app.get("/api/voices")
async def get_voices(request: Request, language: str = Query(default="pt-BR")):
    """As três vozes pt-BR e a que está escolhida nesta conta."""
    user = require_auth(request)
    voices = await list_voices(language)
    return {"voices": voices, "selected": voz_do_usuario(user)}


@app.put("/api/voices/selected")
async def set_voice(body: VozRequest, request: Request):
    """Troca a voz da CONTA — vale na web e no app, e sobrevive ao logout.

    Não apaga áudio nenhum: o MP3 de cada voz tem nome próprio, então voltar
    para a voz anterior reaproveita o que já existe em vez de gerar de novo.
    """
    user = require_auth(request)
    if body.voice not in NOMES_VALIDOS:
        raise HTTPException(400, "Voz não disponível")
    set_user_voice(user["id"], body.voice)
    return {"ok": True, "voice": body.voice}


# =========================================================================
# MARCADORES E NOTAS
#
# Um marcador guarda o TRECHO (índice do trecho de leitura, que é o que o
# player conhece) e a PÁGINA (o que a pessoa reconhece). A nota é opcional.
# Marcador de outro dono devolve 404, como o documento.
# =========================================================================

class MarcadorRequest(BaseModel):
    chunk_index: int
    nota: str = ""


class NotaRequest(BaseModel):
    nota: str


@app.get("/api/documents/{doc_id}/marcadores")
async def get_marcadores(doc_id: str, request: Request):
    user, _ = require_doc(request, doc_id)
    return {"marcadores": list_marcadores(user["id"], doc_id)}


@app.post("/api/documents/{doc_id}/marcadores")
async def add_marcador(doc_id: str, body: MarcadorRequest, request: Request):
    user, _ = require_doc(request, doc_id)
    chunk = get_chunk(doc_id, body.chunk_index)
    if not chunk:
        raise HTTPException(404, "Trecho não encontrado")
    trecho = " ".join(chunk["text_content"].split())[:280]
    return create_marcador(user["id"], doc_id, body.chunk_index, chunk["page_number"], trecho, body.nota[:5000])


@app.get("/api/marcadores")
async def get_todos_marcadores(request: Request):
    user = require_auth(request)
    return {"marcadores": list_marcadores(user["id"])}


@app.put("/api/marcadores/{marcador_id}")
async def edit_marcador(marcador_id: str, body: NotaRequest, request: Request):
    user = require_auth(request)
    m = update_marcador(marcador_id, user["id"], body.nota[:5000])
    if not m:
        raise HTTPException(404, "Marcador não encontrado")
    return m


@app.delete("/api/marcadores/{marcador_id}")
async def remove_marcador(marcador_id: str, request: Request):
    user = require_auth(request)
    if not delete_marcador(marcador_id, user["id"]):
        raise HTTPException(404, "Marcador não encontrado")
    return {"ok": True}


# =========================================================================
# IA — resumo, perguntar ao livro, quiz e podcast  (ver src/ia.py)
#
# Resumo, quiz e podcast demoram (o podcast ainda vira voz depois): rodam em
# segundo plano e ficam GUARDADOS em `ia_resultados` por (documento, tipo,
# trecho). A tela pede, recebe «gerando», e consulta até «pronto». Pedir de
# novo devolve o guardado — só `refazer` gasta outra chamada.
# Perguntar é na hora e não se guarda (cada pergunta é uma).
# =========================================================================

_TIPOS_IA = {"resumo", "quiz", "podcast"}
_ia_em_curso: set[tuple[str, str, str]] = set()


def _ia_limpar_interrompidos() -> None:
    """Resultado que ficou «gerando» quando o servidor reiniciou vira erro."""
    from src.database import get_db
    conn = get_db()
    conn.execute(
        "UPDATE ia_resultados SET conteudo = ? WHERE conteudo LIKE '{\"status\": \"gerando\"%'",
        (json.dumps({"status": "erro", "erro": "Interrompido. Peça de novo."}),),
    )
    conn.commit()
    conn.close()


def _rotulo(doc: dict, faixa: tuple[int, int] | None) -> str:
    if not faixa:
        return f"o livro «{doc['title']}» inteiro"
    return f"as páginas {faixa[0]} a {faixa[1]} do livro «{doc['title']}»"


def _texto_para_ia(doc: dict, escopo: str) -> tuple[str, tuple[int, int] | None]:
    try:
        faixa = ia.ler_escopo(escopo)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    try:
        return ia.montar_texto(get_chunks(doc["id"]), faixa), faixa
    except ia.IaIndisponivel as e:
        raise HTTPException(400, str(e)) from e


def _exigir_ia(doc: dict | None = None) -> None:
    if not ia.ia_ligada():
        raise HTTPException(503, "A IA ainda não está ligada neste servidor.")
    if doc is not None and (doc.get("status") or "pronto") not in ("pronto",):
        raise HTTPException(409, "Espere o documento terminar de ser preparado.")


@app.get("/api/ia/status")
async def ia_status(request: Request):
    require_auth(request)
    return {"ligada": ia.ia_ligada(), "modelo": ia.MODELO if ia.ia_ligada() else ""}


class IaRequest(BaseModel):
    escopo: str = "livro"
    refazer: bool = False


class PerguntaRequest(BaseModel):
    pergunta: str
    escopo: str = "livro"
    historico: list[dict] = []


@app.post("/api/documents/{doc_id}/ia/perguntar")
async def ia_perguntar(doc_id: str, body: PerguntaRequest, request: Request):
    _, doc = require_doc(request, doc_id)
    _exigir_ia(doc)
    pergunta = body.pergunta.strip()
    if not pergunta:
        raise HTTPException(400, "Escreva a pergunta.")
    if len(pergunta) > 2000:
        raise HTTPException(400, "Pergunta longa demais.")
    texto, _ = _texto_para_ia(doc, body.escopo)
    try:
        return await ia.perguntar(doc["title"], texto, pergunta, body.historico)
    except ia.IaIndisponivel as e:
        raise HTTPException(503, str(e)) from e


@app.get("/api/documents/{doc_id}/ia/podcast.mp3")
async def ia_podcast_audio(doc_id: str, request: Request, escopo: str = Query(default="livro")):
    require_doc(request, doc_id)
    guardado = get_ia_resultado(doc_id, "podcast", escopo)
    dados = json.loads(guardado) if guardado else {}
    arquivo = dados.get("arquivo", "")
    caminho = os.path.join(AUDIO_DIR, arquivo)
    if dados.get("status") != "pronto" or not re.fullmatch(r"podcast_[0-9a-f]{8}_[0-9a-f]{8}\.mp3", arquivo) \
            or not os.path.exists(caminho):
        raise HTTPException(404, "Podcast não encontrado")
    return FileResponse(caminho, media_type="audio/mpeg", headers=_AUDIO_PRIVADO)


# 🚨 As rotas com nome fixo (perguntar, podcast.mp3) vêm ANTES desta: senão
# «/ia/{tipo}» casaria com elas e devolveria «Tipo desconhecido».
@app.get("/api/documents/{doc_id}/ia/{tipo}")
async def ia_resultado(doc_id: str, tipo: str, request: Request, escopo: str = Query(default="livro")):
    require_doc(request, doc_id)
    if tipo not in _TIPOS_IA:
        raise HTTPException(404, "Tipo desconhecido")
    guardado = get_ia_resultado(doc_id, tipo, escopo)
    if not guardado:
        return {"status": "vazio"}
    return json.loads(guardado)


@app.post("/api/documents/{doc_id}/ia/{tipo}")
async def ia_pedir(doc_id: str, tipo: str, body: IaRequest, request: Request):
    _, doc = require_doc(request, doc_id)
    if tipo not in _TIPOS_IA:
        raise HTTPException(404, "Tipo desconhecido")
    _exigir_ia(doc)
    escopo = body.escopo.strip() or "livro"
    texto, faixa = _texto_para_ia(doc, escopo)
    chave = (doc_id, tipo, escopo)
    guardado = get_ia_resultado(doc_id, tipo, escopo)
    if chave in _ia_em_curso:
        return {"status": "gerando"}
    if guardado and not body.refazer:
        atual = json.loads(guardado)
        if atual.get("status") == "pronto":
            return atual
    set_ia_resultado(doc_id, tipo, escopo, json.dumps({"status": "gerando"}))
    _ia_em_curso.add(chave)
    asyncio.create_task(_ia_gerar(doc, tipo, escopo, texto, faixa))
    return {"status": "gerando"}


async def _ia_gerar(doc: dict, tipo: str, escopo: str, texto: str, faixa) -> None:
    chave = (doc["id"], tipo, escopo)
    try:
        rotulo = _rotulo(doc, faixa)
        if tipo == "resumo":
            resultado = {"texto": await ia.resumo(doc["title"], texto, rotulo)}
        elif tipo == "quiz":
            resultado = await ia.quiz(doc["title"], texto, rotulo)
        else:
            roteiro = await ia.roteiro_podcast(doc["title"], texto, rotulo)
            import hashlib
            marca = hashlib.md5(escopo.encode()).hexdigest()[:8]
            arquivo = f"podcast_{doc['id']}_{marca}.mp3"
            os.makedirs(AUDIO_DIR, exist_ok=True)
            duracao = await ia.gravar_podcast(roteiro["falas"], os.path.join(AUDIO_DIR, arquivo))
            resultado = {**roteiro, "arquivo": arquivo, "duracao_ms": duracao}
        if get_document(doc["id"]):  # o documento pode ter sido removido no meio
            set_ia_resultado(doc["id"], tipo, escopo, json.dumps({"status": "pronto", **resultado},
                                                                  ensure_ascii=False))
        logger.info("IA %s %s escopo=%s pronta", tipo, doc["id"], escopo)
    except ia.IaIndisponivel as e:
        set_ia_resultado(doc["id"], tipo, escopo, json.dumps({"status": "erro", "erro": str(e)}, ensure_ascii=False))
    except Exception:
        logger.exception("IA %s %s falhou", tipo, doc["id"])
        set_ia_resultado(doc["id"], tipo, escopo, json.dumps(
            {"status": "erro", "erro": "Algo deu errado. Tente de novo."}, ensure_ascii=False))
    finally:
        _ia_em_curso.discard(chave)
