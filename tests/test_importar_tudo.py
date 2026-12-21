"""Entrada de qualquer formato, processamento em segundo plano, marcadores e IA.

O OCR (fotos e PDF escaneado) só roda onde há o idioma do Tesseract — no
container, sim; numa máquina sem ele, esses testes são pulados e o teste do
build no Dockerfile cobre.
"""

import io
import json
import time
import zipfile

import fitz
import pytest

import main
from src import ia, importar
from conftest import espera_pronto


# --- 1. Conversões (sem servidor) ----------------------------------------

def _paginas(pdf: bytes) -> list[str]:
    doc = fitz.open("pdf", pdf)
    return [p.get_text() for p in doc]


def test_texto_vira_pdf_com_titulos_no_sumario():
    md = "# Parte Um\n\nPrimeiro parágrafo da parte.\n\n## Seção 1.1\n\nTexto da seção.\n\n# Parte Dois\n\nFim."
    c = importar.converter([("notas.md", md.encode("utf-8"))])
    doc = fitz.open("pdf", c.pdf)
    assert [t[1] for t in doc.get_toc()] == ["Parte Um", "Seção 1.1", "Parte Dois"]
    assert "Primeiro parágrafo da parte." in "".join(_paginas(c.pdf))


def test_texto_em_cp1252_nao_vira_mojibake():
    c = importar.converter([("antigo.txt", "Ação e coração — ok.".encode("cp1252"))])
    assert "Ação e coração" in "".join(_paginas(c.pdf))


def _docx(paragrafos):
    import docx
    d = docx.Document()
    for estilo, texto in paragrafos:
        d.add_paragraph(texto, style=estilo)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def test_word_mantem_titulos():
    dados = _docx([("Heading 1", "Introdução"), ("Normal", "Corpo do texto."), ("Heading 1", "Capítulo Dois")])
    c = importar.converter([("doc.docx", dados)])
    assert [t[1] for t in fitz.open("pdf", c.pdf).get_toc()] == ["Introdução", "Capítulo Dois"]


def test_titulo_do_word_nao_e_o_primeiro_capitulo_nem_o_nome_padrao():
    import docx
    d = docx.Document()
    d.core_properties.title = "Documento1"          # o que o Word grava sozinho
    d.add_paragraph("Capítulo 1", style="Heading 1")
    d.add_paragraph("Corpo.")
    buf = io.BytesIO(); d.save(buf)
    assert importar.converter([("manso_e_humilde.docx", buf.getvalue())]).titulo == "Manso e humilde"

    d.add_paragraph("Manso e Humilde", style="Title")
    buf = io.BytesIO(); d.save(buf)
    assert importar.converter([("qualquer.docx", buf.getvalue())]).titulo == "Manso e Humilde"


@pytest.mark.parametrize("nome,esperado", [
    ("https://drive.google.com/file/d/1AbCdEfGhIjK/view", "Arquivo do Google Drive"),
    ("https://1drv.ms/b/s!AbCdEf", "Arquivo do OneDrive"),
    ("https://www.dropbox.com/s/abc/livro.pdf?dl=0", "Arquivo do Dropbox"),
    ("https://exemplo.com/blog/como-ler-mais/", "Como ler mais"),
    ("https://exemplo.com/", "Exemplo.com"),
    ("livro_bom.epub", "Livro bom"),
])
def test_titulo_provisorio_nunca_e_view_ou_edit(nome, esperado):
    assert importar._titulo_do_nome(nome) == esperado


def _epub(drm=False):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", """<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>""")
        z.writestr("OEBPS/content.opf", """<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Livro Teste</dc:title><dc:identifier id="id">x</dc:identifier><dc:language>pt</dc:language></metadata>
<manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
<spine><itemref idref="c1"/></spine></package>""")
        z.writestr("OEBPS/nav.xhtml", """<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol><li><a href="c1.xhtml">Capítulo Um</a></li></ol></nav></body></html>""")
        z.writestr("OEBPS/c1.xhtml", """<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Capítulo Um</h1>
<p>Era uma vez um livro de teste com texto suficiente para virar página.</p></body></html>""")
        if drm:
            z.writestr("META-INF/encryption.xml", """<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
<enc:CipherData><enc:CipherReference URI="OEBPS/c1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>""")
    return buf.getvalue()


def test_epub_vira_pdf_e_guarda_o_titulo():
    c = importar.converter([("livro.epub", _epub())])
    assert "Era uma vez um livro de teste" in "".join(_paginas(c.pdf))
    assert c.titulo == "Livro Teste"


def test_epub_com_drm_e_recusado_com_frase():
    with pytest.raises(importar.ImportacaoRecusada, match="proteção|DRM"):
        importar.converter([("protegido.epub", _epub(drm=True))])


def test_formato_desconhecido_e_recusado():
    with pytest.raises(importar.ImportacaoRecusada):
        importar.converter([("planilha.zip", b"PK\x03\x04" + b"\x00" * 100)])


def test_misturar_foto_com_documento_e_recusado(monkeypatch):
    monkeypatch.setattr(importar, "ocr_disponivel", lambda: True)
    jpeg = _jpeg()
    with pytest.raises(importar.ImportacaoRecusada):
        importar.converter([("a.jpg", jpeg), ("b.txt", b"texto qualquer aqui")])


def _jpeg():
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (60, 80), "white").save(buf, "JPEG")
    return buf.getvalue()


def test_acrescentar_paginas_no_fim_mantem_o_comeco():
    a = importar.converter([("a.txt", "Primeira parte do livro.".encode())])
    b = importar.converter([("b.txt", "Segunda parte, fotografada depois.".encode())])
    pdf, antes = importar.acrescentar_paginas(a.pdf, b)
    paginas = _paginas(pdf)
    assert antes == 1 and len(paginas) == 2
    assert "Primeira parte" in paginas[0] and "Segunda parte" in paginas[1]


# --- 2. Links (nuvem e proteção) -----------------------------------------

@pytest.mark.parametrize("url,esperado", [
    ("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing",
     "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&export=download&confirm=t"),
    ("https://docs.google.com/document/d/1XyZ0123456789abcdefGHIJ/edit", "https://docs.google.com/document/d/1XyZ0123456789abcdefGHIJ/export?format=pdf"),
    ("https://www.dropbox.com/s/abc/livro.pdf?dl=0", "dl=1"),
    ("https://1drv.ms/b/s!AbCdEf", "https://api.onedrive.com/v1.0/shares/u!"),
])
def test_link_de_nuvem_vira_link_de_download(url, esperado):
    assert esperado in importar.link_direto(url)


def test_planilha_e_pasta_do_drive_sao_recusadas():
    with pytest.raises(importar.ImportacaoRecusada):
        importar.link_direto("https://docs.google.com/spreadsheets/d/1XyZ0123456789abcdefGHIJ/edit")
    with pytest.raises(importar.ImportacaoRecusada):
        importar.link_direto("https://drive.google.com/drive/folders/XYZ")


@pytest.mark.parametrize("url", [
    "http://127.0.0.1/x", "http://localhost:8080/x", "http://169.254.169.254/latest/meta-data",
    "http://10.0.1.8/", "ftp://exemplo.com/a.pdf", "https://exemplo.com:8443/a.pdf",
])
def test_link_para_rede_interna_e_barrado(url):
    with pytest.raises(importar.ImportacaoRecusada):
        importar._garantir_publico(url)


# --- 3. Rotas de entrada (segundo plano) ---------------------------------

def _envia(client, headers, nome, dados, mime="application/octet-stream"):
    r = client.post("/api/documents", headers=headers, files={"file": (nome, dados, mime)})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "processando"
    return espera_pronto(client, headers, r.json()["id"])


def _doc(client, headers, doc_id):
    return client.get(f"/api/documents/{doc_id}", headers=headers).json()


def test_envio_de_texto_markdown_e_word_fica_pronto(client, cria_usuario):
    headers, _ = cria_usuario("Formatos", "formatos@echo.test")
    for nome, dados in [
        ("notas.txt", "Um texto simples para ouvir. Segunda frase.".encode()),
        ("notas.md", "# Título\n\nCorpo do texto em markdown.".encode()),
        ("doc.docx", _docx([("Heading 1", "Capítulo"), ("Normal", "Texto do documento Word.")])),
        ("livro.epub", _epub()),
    ]:
        doc_id = _envia(client, headers, nome, dados)
        d = _doc(client, headers, doc_id)
        assert d["document"]["status"] == "pronto", (nome, d["document"])
        assert d["audio_total"] >= 1, nome


def test_cada_capitulo_comeca_um_trecho(client, cria_usuario):
    """Dois capítulos curtos na mesma página não dividem o mesmo trecho."""
    headers, _ = cria_usuario("Capitulos", "capitulos@echo.test")
    dados = _docx([
        ("Heading 1", "Capítulo Um — A Mansidão"), ("Normal", "Primeiro parágrafo do um."), ("Normal", "Segundo do um."),
        ("Heading 1", "Capítulo Dois — O Coração"), ("Normal", "Primeiro parágrafo do dois."),
    ])
    doc_id = _envia(client, headers, "caps.docx", dados)
    trechos = [c["text"] for c in _doc(client, headers, doc_id)["chunks"]]
    assert len(trechos) == 2, trechos
    assert trechos[0].startswith("Capítulo Um") and "Dois" not in trechos[0]
    assert trechos[1].startswith("Capítulo Dois")


def test_formato_recusado_responde_na_hora(client, cria_usuario):
    headers, _ = cria_usuario("Recusa", "recusa@echo.test")
    r = client.post("/api/documents", headers=headers, files={"file": ("x.doc", b"\xd0\xcf\x11\xe0" + b"\0" * 600)})
    assert r.status_code == 400
    assert r.json()["detail"]


def test_foto_sem_ocr_no_servidor_avisa(client, cria_usuario, monkeypatch):
    monkeypatch.setattr(main, "ocr_disponivel", lambda: False)
    headers, _ = cria_usuario("SemOcr", "semocr@echo.test")
    r = client.post("/api/documents", headers=headers, files={"file": ("p.jpg", _jpeg(), "image/jpeg")})
    assert r.status_code == 503


def test_texto_colado(client, cria_usuario):
    headers, _ = cria_usuario("Colar", "colar@echo.test")
    r = client.post("/api/documents/texto", headers=headers,
                    json={"texto": "Artigo colado do site.\n\nSegundo parágrafo.", "titulo": "Meu artigo"})
    assert r.status_code == 200, r.text
    doc_id = espera_pronto(client, headers, r.json()["id"])
    d = _doc(client, headers, doc_id)["document"]
    assert d["status"] == "pronto" and d["title"] == "Meu artigo" and d["origem"] == "texto"


def test_link_baixado_vira_documento(client, cria_usuario, monkeypatch):
    html = ("<html><head><title>Artigo da Web</title></head><body><nav>menu menu menu</nav><article>"
            # parágrafos DIFERENTES: o trafilatura descarta texto repetido
            + "".join(f"<p>Parágrafo {i} do artigo, com uma ideia diferente para ouvir.</p>" for i in range(8))
            + "</article><footer>rodapé</footer></body></html>").encode()
    monkeypatch.setattr(main, "baixar", lambda url: ("artigo.html", html, "text/html"))
    headers, _ = cria_usuario("Link", "link@echo.test")
    r = client.post("/api/documents/link", headers=headers, json={"url": "https://exemplo.com/artigo"})
    assert r.status_code == 200, r.text
    doc_id = espera_pronto(client, headers, r.json()["id"])
    d = _doc(client, headers, doc_id)["document"]
    assert d["status"] == "pronto", d
    texto = client.get(f"/api/documents/{doc_id}/chunks/0/text", headers=headers).json()
    assert "rodapé" not in json.dumps(texto, ensure_ascii=False)


def test_link_que_falha_vira_erro_com_frase_e_tenta_de_novo(client, cria_usuario, monkeypatch):
    def falha(url):
        raise importar.ImportacaoRecusada("Esse link é privado. Compartilhe como «qualquer pessoa com o link».")
    monkeypatch.setattr(main, "baixar", falha)
    headers, _ = cria_usuario("LinkErro", "linkerro@echo.test")
    r = client.post("/api/documents/link", headers=headers, json={"url": "https://drive.google.com/file/d/X/view"})
    doc_id = espera_pronto(client, headers, r.json()["id"])
    d = _doc(client, headers, doc_id)["document"]
    assert d["status"] == "erro" and "qualquer pessoa" in d["status_detalhe"]

    monkeypatch.setattr(main, "baixar", lambda url: ("a.txt", "Agora deu certo o download.".encode(), "text/plain"))
    assert client.post(f"/api/documents/{doc_id}/tentar-de-novo", headers=headers).status_code == 200
    espera_pronto(client, headers, doc_id)
    assert _doc(client, headers, doc_id)["document"]["status"] == "pronto"


def test_acrescentar_paginas_numera_os_trechos_depois(client, cria_usuario, sobe_documento, tmp_raiz):
    headers, _ = cria_usuario("Acrescenta", "acrescenta@echo.test")
    doc_id = sobe_documento(headers, "base-acrescentar.pdf")
    antes = _doc(client, headers, doc_id)
    extra = fitz.open()
    extra.new_page().insert_text((72, 100), "Capítulo de hoje, lido agora.", fontsize=14)
    r = client.post(f"/api/documents/{doc_id}/paginas", headers=headers,
                    files={"files": ("extra.pdf", extra.tobytes(), "application/pdf")})
    assert r.status_code == 200, r.text
    espera_pronto(client, headers, doc_id)
    depois = _doc(client, headers, doc_id)
    assert depois["document"]["total_pages"] == antes["document"]["total_pages"] + 1
    indices = [c["index"] for c in depois["chunks"]]
    assert indices == list(range(len(indices))), "trechos sem buraco nem repetição"
    assert depois["chunks"][-1]["page"] == depois["document"]["total_pages"]


def test_renomear_e_remover_limpa_a_entrada(client, cria_usuario, sobe_documento):
    import os
    headers, _ = cria_usuario("Nome", "nome@echo.test")
    doc_id = sobe_documento(headers, "renomear.pdf")
    r = client.put(f"/api/documents/{doc_id}", headers=headers, json={"title": "Nome novo"})
    assert r.status_code == 200 and r.json()["title"] == "Nome novo"
    os.makedirs(main._pasta_entrada(doc_id), exist_ok=True)
    assert client.delete(f"/api/documents/{doc_id}", headers=headers).status_code == 200
    assert not os.path.exists(main._pasta_entrada(doc_id))


def test_documento_de_outro_dono_nao_recebe_paginas(client, cria_usuario, sobe_documento):
    a, _ = cria_usuario("DonoA", "donoa-pag@echo.test")
    b, _ = cria_usuario("DonoB", "donob-pag@echo.test")
    doc_id = sobe_documento(a, "alheio.pdf")
    extra = fitz.open()
    extra.new_page().insert_text((72, 100), "invasão", fontsize=14)
    r = client.post(f"/api/documents/{doc_id}/paginas", headers=b,
                    files={"files": ("x.pdf", extra.tobytes(), "application/pdf")})
    assert r.status_code == 404


# --- 4. OCR (só onde há o idioma do Tesseract) -----------------------------

ocr = pytest.mark.skipif(not importar.ocr_disponivel(), reason="sem tessdata «por» nesta máquina")


@ocr
def test_foto_de_pagina_vira_texto():
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new("RGB", (1600, 2200), "white")
    d = ImageDraw.Draw(img)
    try:
        fonte = ImageFont.truetype("DejaVuSans.ttf", 54)
    except OSError:
        fonte = ImageFont.load_default(54)
    for i, linha in enumerate(["Manso e humilde de coração", "Jesus não é rápido em condenar,",
                               "mas é rápido em acolher."]):
        d.text((120, 300 + i * 110), linha, fill="black", font=fonte)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=90)
    c = importar.converter([("pagina.jpg", buf.getvalue())])
    texto = "".join(_paginas(c.pdf)).lower()
    assert "humilde" in texto and "acolher" in texto
    assert c.paginas_ocr == 1


# --- 5. Marcadores -----------------------------------------------------------

def test_marcador_com_nota_editar_e_apagar(client, cria_usuario, sobe_documento):
    headers, _ = cria_usuario("Marca", "marca@echo.test")
    doc_id = sobe_documento(headers, "marcador.pdf")
    r = client.post(f"/api/documents/{doc_id}/marcadores", headers=headers, json={"chunk_index": 0, "nota": "rever"})
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["pagina"] >= 1 and m["trecho"] and m["nota"] == "rever"
    r = client.put(f"/api/marcadores/{m['id']}", headers=headers, json={"nota": "mudei"})
    assert r.json()["nota"] == "mudei"
    todos = client.get("/api/marcadores", headers=headers).json()["marcadores"]
    assert todos[0]["id"] == m["id"]
    assert client.delete(f"/api/marcadores/{m['id']}", headers=headers).status_code == 200
    assert client.get(f"/api/documents/{doc_id}/marcadores", headers=headers).json()["marcadores"] == []


def test_marcador_de_outro_dono_e_invisivel(client, cria_usuario, sobe_documento):
    a, _ = cria_usuario("MA", "ma@echo.test")
    b, _ = cria_usuario("MB", "mb@echo.test")
    doc_id = sobe_documento(a, "marcador-a.pdf")
    m = client.post(f"/api/documents/{doc_id}/marcadores", headers=a, json={"chunk_index": 0}).json()
    assert client.put(f"/api/marcadores/{m['id']}", headers=b, json={"nota": "x"}).status_code == 404
    assert client.delete(f"/api/marcadores/{m['id']}", headers=b).status_code == 404
    assert client.get("/api/marcadores", headers=b).json()["marcadores"] == []


# --- 6. IA ---------------------------------------------------------------------

def test_ia_desligada_responde_503_com_frase(client, cria_usuario, sobe_documento, monkeypatch):
    monkeypatch.delenv("ECHO_IA_CHAVE", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    headers, _ = cria_usuario("SemIA", "semia@echo.test")
    doc_id = sobe_documento(headers, "sem-ia.pdf")
    assert client.get("/api/ia/status", headers=headers).json()["ligada"] is False
    r = client.post(f"/api/documents/{doc_id}/ia/resumo", headers=headers, json={})
    assert r.status_code == 503 and "IA" in r.json()["detail"]
    r = client.post(f"/api/documents/{doc_id}/ia/perguntar", headers=headers, json={"pergunta": "oi"})
    assert r.status_code == 503


@pytest.fixture()
def ia_falsa(monkeypatch):
    """Sem rede: devolve respostas fixas e guarda o que foi pedido."""
    monkeypatch.setenv("ECHO_IA_CHAVE", "teste")
    pedidos = []

    async def _chamar(titulo, texto, pedido, schema=None, max_tokens=16000):
        pedidos.append({"texto": texto, "pedido": pedido, "schema": schema})
        if schema is ia._SCHEMA_RESPOSTA:
            return {"resposta": "Ele acolhe (p. 1).", "paginas": [1], "no_livro": True}
        if schema is ia._SCHEMA_QUIZ:
            return {"perguntas": [
                {"pergunta": "Q?", "opcoes": ["a", "b", "c", "d"], "correta": 2, "explicacao": "e", "pagina": 1},
                {"pergunta": "inválida", "opcoes": ["a", "b"], "correta": 7, "explicacao": "e", "pagina": 1},
            ]}
        if schema is ia._SCHEMA_PODCAST:
            return {"titulo": "T", "falas": [{"quem": q, "texto": f"fala {i}"} for i, q in enumerate("ABAB")]}
        return "Resumo do livro (p. 1)."

    async def _gravar(falas, destino):
        with open(destino, "wb") as f:
            f.write(b"\xff\xfb\x90\x64" * 100)
        return 1234

    monkeypatch.setattr(ia, "_chamar", _chamar)
    monkeypatch.setattr(ia, "gravar_podcast", _gravar)
    return pedidos


def _espera_ia(client, headers, doc_id, tipo, escopo="livro"):
    for _ in range(200):
        r = client.get(f"/api/documents/{doc_id}/ia/{tipo}?escopo={escopo}", headers=headers).json()
        if r["status"] in ("pronto", "erro"):
            return r
        time.sleep(0.02)
    raise AssertionError("IA não terminou")


def test_resumo_fica_guardado_e_so_refazer_chama_de_novo(client, cria_usuario, sobe_documento, ia_falsa):
    headers, _ = cria_usuario("Resumo", "resumo@echo.test")
    doc_id = sobe_documento(headers, "resumo.pdf")
    assert client.post(f"/api/documents/{doc_id}/ia/resumo", headers=headers, json={}).json()["status"] == "gerando"
    r = _espera_ia(client, headers, doc_id, "resumo")
    assert r["status"] == "pronto" and "p. 1" in r["texto"]
    assert "[página 1]" in ia_falsa[0]["texto"], "o texto vai com a marca da página"
    client.post(f"/api/documents/{doc_id}/ia/resumo", headers=headers, json={})
    assert len(ia_falsa) == 1, "pedir de novo devolve o guardado"
    client.post(f"/api/documents/{doc_id}/ia/resumo", headers=headers, json={"refazer": True})
    _espera_ia(client, headers, doc_id, "resumo")
    assert len(ia_falsa) == 2


def test_escopo_de_paginas_manda_so_aquelas(client, cria_usuario, sobe_documento, ia_falsa):
    headers, _ = cria_usuario("Escopo", "escopo@echo.test")
    doc_id = sobe_documento(headers, "escopo.pdf")
    client.post(f"/api/documents/{doc_id}/ia/resumo", headers=headers, json={"escopo": "paginas:2-2"})
    _espera_ia(client, headers, doc_id, "resumo", "paginas:2-2")
    assert "[página 2]" in ia_falsa[0]["texto"] and "[página 1]" not in ia_falsa[0]["texto"]
    r = client.post(f"/api/documents/{doc_id}/ia/resumo", headers=headers, json={"escopo": "paginas:9-2"})
    assert r.status_code == 400


def test_quiz_descarta_pergunta_com_indice_invalido(client, cria_usuario, sobe_documento, ia_falsa):
    headers, _ = cria_usuario("Quiz", "quiz@echo.test")
    doc_id = sobe_documento(headers, "quiz.pdf")
    client.post(f"/api/documents/{doc_id}/ia/quiz", headers=headers, json={})
    r = _espera_ia(client, headers, doc_id, "quiz")
    assert [p["pergunta"] for p in r["perguntas"]] == ["Q?"]


def test_perguntar_e_podcast(client, cria_usuario, sobe_documento, ia_falsa):
    headers, _ = cria_usuario("Pergunta", "pergunta@echo.test")
    doc_id = sobe_documento(headers, "pergunta.pdf")
    r = client.post(f"/api/documents/{doc_id}/ia/perguntar", headers=headers, json={"pergunta": "Quem acolhe?"})
    assert r.status_code == 200, r.text
    assert r.json()["paginas"] == [1]
    client.post(f"/api/documents/{doc_id}/ia/podcast", headers=headers, json={})
    r = _espera_ia(client, headers, doc_id, "podcast")
    assert r["status"] == "pronto" and r["duracao_ms"] == 1234
    audio = client.get(f"/api/documents/{doc_id}/ia/podcast.mp3", headers=headers)
    assert audio.status_code == 200 and audio.headers["content-type"] == "audio/mpeg"
    assert "gzip" not in audio.headers.get("content-encoding", "")


def test_podcast_de_outro_dono_e_404(client, cria_usuario, sobe_documento, ia_falsa):
    a, _ = cria_usuario("PA", "pa@echo.test")
    b, _ = cria_usuario("PB", "pb@echo.test")
    doc_id = sobe_documento(a, "podcast-a.pdf")
    client.post(f"/api/documents/{doc_id}/ia/podcast", headers=a, json={})
    _espera_ia(client, a, doc_id, "podcast")
    assert client.get(f"/api/documents/{doc_id}/ia/podcast.mp3", headers=b).status_code == 404
    assert client.get(f"/api/documents/{doc_id}/ia/resumo", headers=b).status_code == 404


def test_texto_grande_demais_e_recusado_sem_cortar():
    chunks = [{"page_number": 1, "text_content": "x" * (ia.LIMITE_CARACTERES + 10)}]
    with pytest.raises(ia.IaIndisponivel, match="capítulo"):
        ia.montar_texto(chunks, None)


# --- 7. Vozes ------------------------------------------------------------------

def test_vozes_de_outros_idiomas_aparecem_com_o_idioma(client, cria_usuario):
    headers, _ = cria_usuario("Idiomas", "idiomas@echo.test")
    vozes = client.get("/api/voices?language=todas", headers=headers).json()["voices"]
    idiomas = {v["locale"] for v in vozes}
    assert {"pt-BR", "en-US", "es-ES", "fr-FR", "de-DE", "it-IT"} <= idiomas
    assert all(v["idioma"] for v in vozes)
    assert "en-US-AndrewNeural" not in {v["name"] for v in vozes}, "listada mas não fala"
    assert client.put("/api/voices/selected", headers=headers, json={"voice": "en-US-AvaNeural"}).status_code == 200


def test_lista_padrao_esconde_o_que_nao_esta_pronto(client, cria_usuario, monkeypatch):
    """O app antigo do iPhone não sabe abrir livro «processando» ou com erro."""
    def falha(url):
        raise importar.ImportacaoRecusada("Link quebrado.")
    monkeypatch.setattr(main, "baixar", falha)
    headers, _ = cria_usuario("Lista", "lista-estado@echo.test")
    r = client.post("/api/documents/link", headers=headers, json={"url": "https://exemplo.com/x"})
    doc_id = espera_pronto(client, headers, r.json()["id"])
    padrao = [d["id"] for d in client.get("/api/documents", headers=headers).json()["documents"]]
    todos = [d["id"] for d in client.get("/api/documents?estado=todos", headers=headers).json()["documents"]]
    assert doc_id not in padrao and doc_id in todos
