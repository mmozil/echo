"""Importar qualquer coisa para o Echo — e tudo vira PDF.

O leitor inteiro foi construído sobre PDF: a página desenhada, a palavra que
acende enquanto a voz lê, o sumário, a busca, o toque para ler dali. Em vez de
ensinar cada pedaço a entender EPUB, Word, foto e página da web, cada formato é
CONVERTIDO num PDF de verdade na entrada. Dali em diante é o mesmo caminho de
sempre, e o que já foi medido e corrigido no leitor continua valendo.

    foto / PDF escaneado  → OCR (Tesseract, português) → página com a FOTO e o
                            texto invisível por cima, na posição de cada palavra
    EPUB / MOBI / FB2     → MuPDF diagrama em A5 e converte
    Word (.docx)          → HTML → MuPDF diagrama em A5
    texto / colar / .md   → HTML → MuPDF diagrama em A5
    página da web (link)  → trafilatura tira o texto do artigo → A5
    Drive / OneDrive /
    Dropbox / Docs (link) → link de download direto → um dos caminhos acima

Nada aqui fala com o banco nem com a rede do app: entra bytes, sai bytes.
Quem decide quando e em que ordem é `main.py`.
"""

from __future__ import annotations

import base64
import functools
import html
import io
import ipaddress
import logging
import os
import re
import socket
import zipfile
from dataclasses import dataclass, field
from typing import Callable
from urllib.parse import parse_qs, urlencode, urljoin, urlparse, urlunparse

import pymupdf

logger = logging.getLogger("echo.importar")

Progresso = Callable[[int, int], None]


class ImportacaoRecusada(Exception):
    """Recusa com frase PARA A PESSOA — vai para a tela como está.

    Toda recusa diz o motivo e o que fazer. «Erro ao processar» sozinho não
    ajuda ninguém a resolver.
    """


@dataclass
class Convertido:
    pdf: bytes
    titulo: str = ""
    autor: str = ""
    origem: str = ""          # pdf · foto · pdf_escaneado · epub · docx · texto · web
    paginas_ocr: int = 0
    avisos: list[str] = field(default_factory=list)


# =========================================================================
# 1. QUE ARQUIVO É ESTE — pelos BYTES, não pelo nome
# =========================================================================
# O nome mente: foto do iPhone chega como «IMG_0012.JPG» sendo HEIC, e o
# Drive devolve «download» sem extensão nenhuma. Os primeiros bytes não mentem.

_MARCAS_HEIF = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1", b"avif"}
_EBOOKS = {".mobi": "mobi", ".fb2": "fb2", ".azw": "mobi", ".azw3": "mobi", ".prc": "mobi"}

FORMATOS_ACEITOS = "PDF, foto (JPG, PNG, HEIC), EPUB, Word (.docx), texto (.txt) ou página da web"


def detectar_tipo(nome: str, conteudo: bytes) -> str:
    """Devolve pdf · imagem · epub · docx · ebook:<tipo> · html · texto."""
    if not conteudo:
        raise ImportacaoRecusada("O arquivo chegou vazio. Tente enviar de novo.")
    cabeca = conteudo[:64]
    ext = os.path.splitext(nome or "")[1].lower()

    if b"%PDF-" in conteudo[:1024]:
        return "pdf"
    if cabeca[:3] == b"\xff\xd8\xff" or cabeca[:8] == b"\x89PNG\r\n\x1a\n":
        return "imagem"
    if cabeca[:4] == b"RIFF" and cabeca[8:12] == b"WEBP":
        return "imagem"
    if cabeca[4:8] == b"ftyp" and cabeca[8:12] in _MARCAS_HEIF:
        return "imagem"
    if cabeca[:4] in (b"II*\x00", b"MM\x00*"):
        return "imagem"
    if cabeca[:2] == b"PK":
        try:
            z = zipfile.ZipFile(io.BytesIO(conteudo))
            nomes = set(z.namelist())
            if "mimetype" in nomes and z.read("mimetype").strip() == b"application/epub+zip":
                return "epub"
            if "word/document.xml" in nomes:
                return "docx"
        except zipfile.BadZipFile:
            pass
        raise ImportacaoRecusada(
            "Esse arquivo compactado não é um livro (EPUB) nem um documento do Word. "
            f"Dá para ler: {FORMATOS_ACEITOS}."
        )
    if ext in _EBOOKS:
        return "ebook:" + _EBOOKS[ext]
    if ext == ".doc":
        raise ImportacaoRecusada("Esse é o formato antigo do Word (.doc). Abra no Word e salve como .docx ou PDF.")
    inicio = conteudo[:2048].lstrip().lower()
    if ext in (".html", ".htm") or inicio.startswith((b"<!doctype html", b"<html")):
        return "html"
    if _parece_texto(conteudo):
        return "texto"
    raise ImportacaoRecusada(f"Não reconheci esse formato. Dá para ler: {FORMATOS_ACEITOS}.")


def _decodificar(conteudo: bytes) -> str:
    for codificacao in ("utf-8-sig", "cp1252"):
        try:
            return conteudo.decode(codificacao)
        except UnicodeDecodeError:
            continue
    return conteudo.decode("utf-8", errors="replace")


def _parece_texto(conteudo: bytes) -> bool:
    amostra = conteudo[:8000]
    if b"\x00" in amostra:
        return False
    texto = _decodificar(amostra)
    if not texto.strip():
        return False
    legiveis = sum(1 for c in texto if c.isprintable() or c in "\n\r\t")
    return legiveis / len(texto) > 0.97


# =========================================================================
# 2. DIAGRAMAR TEXTO EM PÁGINAS (EPUB, Word, texto colado, página da web)
# =========================================================================
# A5 porque é o tamanho de livro de bolso e cabe na tela do celular sem zoom.
# O título usa corpo de letra MAIOR de propósito: o sumário do Echo é
# derivado da tipografia (`derivar_titulos`), e é isso que o faz enxergar
# os capítulos de um .docx ou de um .txt sem marcador nenhum.

PAGINA = pymupdf.paper_rect("a5")
MARGEM = 40
_LIMITE_PAGINAS_DIAGRAMADAS = 4000  # trava contra laço sem fim num HTML patológico

_CSS = """
* { font-family: sans-serif; }
body { font-size: 11pt; line-height: 1.45; color: #111; }
h1 { font-size: 18pt; font-weight: bold; margin: 0 0 12pt 0; }
h2 { font-size: 15pt; font-weight: bold; margin: 16pt 0 6pt 0; }
h3 { font-size: 13pt; font-weight: bold; margin: 12pt 0 4pt 0; }
h4, h5, h6 { font-size: 11.5pt; font-weight: bold; margin: 10pt 0 4pt 0; }
p { margin: 0 0 7pt 0; }
li { margin: 0 0 4pt 0; }
blockquote { margin: 6pt 0 6pt 14pt; font-style: italic; }
pre, code { font-family: monospace; font-size: 9.5pt; }
"""


def diagramar_html(corpo: str, titulo: str = "", autor: str = "") -> bytes:
    """HTML simples → PDF A5 com texto de verdade (selecionável e extraível)."""
    if not re.sub(r"<[^>]+>", "", corpo).strip():
        raise ImportacaoRecusada("Não encontrei texto para ler.")
    story = pymupdf.Story(html=corpo, user_css=_CSS)
    saida = io.BytesIO()
    escritor = pymupdf.DocumentWriter(saida)
    area = PAGINA + (MARGEM, MARGEM, -MARGEM, -MARGEM)
    # O sumário sai dos PRÓPRIOS títulos (<h1>…<h4>) com a página onde cada
    # um caiu. Sem isto o Echo teria de adivinhar pelo tamanho da letra — e
    # num documento curto a adivinhação não acha nada.
    sumario: list[list] = []
    pagina_atual = [0]

    def anotar(pos):
        if pos.heading and (pos.open_close & 1) and pos.text.strip():
            sumario.append([min(pos.heading, 4), pos.text.strip()[:120], pagina_atual[0]])

    mais = True
    while mais:
        pagina_atual[0] += 1
        dispositivo = escritor.begin_page(PAGINA)
        mais, _ = story.place(area)
        story.element_positions(anotar)
        story.draw(dispositivo)
        escritor.end_page()
        if pagina_atual[0] >= _LIMITE_PAGINAS_DIAGRAMADAS:
            break
    escritor.close()
    doc = pymupdf.open("pdf", saida.getvalue())
    doc.set_metadata({"title": titulo or "", "author": autor or "", "creator": "Echo"})
    if sumario:
        # set_toc exige que o 1º nível seja 1 e que nenhum pule degrau.
        base = min(n for n, _, _ in sumario)
        ajustado, anterior = [], 0
        for nivel, texto, pagina in sumario:
            nivel = min(nivel - base + 1, anterior + 1)
            ajustado.append([nivel, texto, pagina])
            anterior = nivel
        try:
            doc.set_toc(ajustado)
        except Exception as e:
            logger.info("diagramar: sumário descartado (%s)", e)
    return doc.tobytes(garbage=3, deflate=True)


def _esc(texto: str) -> str:
    return html.escape(texto, quote=False)


_FIM_DE_PARAGRAFO = re.compile(r"[.!?:;…»”\"')\]]\s*$")
_TITULO_MD = re.compile(r"^(#{1,6})\s+(.*)$")
_ITEM_DE_LISTA = re.compile(r"^[-*•]\s+")


def texto_para_html(texto: str, titulo: str = "") -> str:
    """Texto puro (ou markdown leve) → HTML de parágrafos.

    🚨 Texto copiado de PDF chega com quebra de linha a cada ~80 caracteres e
    SEM linha em branco entre parágrafos. Tratar cada linha como parágrafo
    faria a voz parar no meio da frase a cada linha. Regra: linha em branco
    separa parágrafo; sem linha em branco, só a linha que TERMINA frase fecha
    o parágrafo — as outras se juntam à seguinte.
    """
    texto = texto.replace("\r\n", "\n").replace("\r", "\n").strip()
    partes: list[str] = []
    if titulo:
        partes.append(f"<h1>{_esc(titulo)}</h1>")

    blocos = re.split(r"\n\s*\n", texto)
    for bloco in blocos:
        linhas = [ln.strip() for ln in bloco.split("\n") if ln.strip()]
        paragrafo: list[str] = []

        def fechar():
            if paragrafo:
                partes.append(f"<p>{_esc(' '.join(paragrafo))}</p>")
                paragrafo.clear()

        for ln in linhas:
            m = _TITULO_MD.match(ln)
            if m:
                fechar()
                nivel = min(len(m.group(1)) + (1 if titulo else 0), 4)
                partes.append(f"<h{nivel}>{_esc(m.group(2).strip('# '))}</h{nivel}>")
                continue
            item = _ITEM_DE_LISTA.match(ln)
            if item:
                fechar()
                partes.append(f"<p>• {_esc(ln[item.end():])}</p>")
                continue
            ln = re.sub(r"(\*\*|__)(.+?)\1", r"\2", ln)  # **negrito** vira texto
            paragrafo.append(ln)
            if len(blocos) == 1 and _FIM_DE_PARAGRAFO.search(ln):
                fechar()
        fechar()
    return "\n".join(partes)


def texto_para_pdf(texto: str, titulo: str = "", com_cabecalho: bool = False) -> Convertido:
    """Texto → PDF. `com_cabecalho` põe o título no TOPO da página (texto colado
    com título digitado); arquivo .txt não ganha cabeçalho — senão a voz leria
    o nome do arquivo antes do texto."""
    texto = texto.strip()
    if len(texto) < 2:
        raise ImportacaoRecusada("O texto está vazio.")
    if not titulo:
        primeira = texto.split("\n", 1)[0].strip().lstrip("# ").strip()
        titulo = primeira if len(primeira) <= 80 else primeira[:77].rstrip() + "…"
    corpo = texto_para_html(texto, titulo if com_cabecalho else "")
    return Convertido(pdf=diagramar_html(corpo, titulo), titulo=titulo, origem="texto")


# --- Word ---------------------------------------------------------------

_ESTILO_TITULO = re.compile(r"^(heading|t[íi]tulo|title)\s*(\d)?", re.IGNORECASE)


def docx_para_pdf(conteudo: bytes, nome: str = "") -> Convertido:
    try:
        import docx  # python-docx
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError as e:  # pragma: no cover — dependência da imagem
        raise ImportacaoRecusada("Leitura de Word indisponível no servidor.") from e
    try:
        documento = docx.Document(io.BytesIO(conteudo))
    except Exception as e:
        raise ImportacaoRecusada("Não consegui abrir esse arquivo do Word. Ele pode estar corrompido ou protegido.") from e

    partes: list[str] = []
    primeiro_titulo = ""
    corpo = documento.element.body
    for filho in corpo.iterchildren():
        tag = filho.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(filho, documento)
            texto = p.text.strip()
            if not texto:
                continue
            estilo = (p.style.name if p.style is not None else "") or ""
            m = _ESTILO_TITULO.match(estilo)
            if m:
                nivel = 1 if estilo.lower().startswith(("title", "título", "titulo")) and not m.group(2) else int(m.group(2) or 1)
                nivel = max(1, min(nivel, 4))
                partes.append(f"<h{nivel}>{_esc(texto)}</h{nivel}>")
                # Só o estilo «Título» do Word diz o nome do documento; o
                # primeiro «Título 1» costuma ser «Capítulo 1».
                if estilo.lower().startswith(("title", "título", "titulo")):
                    primeiro_titulo = primeiro_titulo or texto
            elif "list" in estilo.lower() or "lista" in estilo.lower():
                partes.append(f"<p>• {_esc(texto)}</p>")
            else:
                partes.append(f"<p>{_esc(texto)}</p>")
        elif tag == "tbl":
            # Tabela vira linhas faladas: «célula · célula · célula».
            for linha in Table(filho, documento).rows:
                celulas = []
                for c in linha.cells:
                    t = c.text.strip()
                    if t and (not celulas or celulas[-1] != t):  # célula mesclada repete
                        celulas.append(t)
                if celulas:
                    partes.append(f"<p>{_esc(' · '.join(celulas))}</p>")

    props = documento.core_properties
    titulo = (props.title or "").strip() or primeiro_titulo or _titulo_do_nome(nome)
    # O Word grava «Documento1», «Document» etc. como nome padrão: não é título.
    if re.fullmatch(r"(documento|document|doc|sem t[ií]tulo|untitled)\s*\d*", titulo.lower()):
        titulo = primeiro_titulo or _titulo_do_nome(nome)
    autor = (props.author or "").strip()
    if not partes:
        raise ImportacaoRecusada("Esse documento do Word não tem texto.")
    return Convertido(pdf=diagramar_html("\n".join(partes), titulo, autor), titulo=titulo, autor=autor, origem="docx")


# --- EPUB / MOBI / FB2 ------------------------------------------------------

_FONTE_OFUSCADA = ("http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC")


def _epub_tem_drm(conteudo: bytes) -> bool:
    """EPUB com DRM tem o TEXTO cifrado — o MuPDF abriria e mostraria lixo.

    `encryption.xml` também aparece em EPUB livre, só para ofuscar FONTE
    (algoritmos IDPF/Adobe acima). DRM é quando há cifra em arquivo que não é
    fonte.
    """
    try:
        z = zipfile.ZipFile(io.BytesIO(conteudo))
        if "META-INF/encryption.xml" not in z.namelist():
            return False
        xml = z.read("META-INF/encryption.xml").decode("utf-8", errors="ignore")
    except Exception:
        return False
    for bloco in re.findall(r"<(?:\w+:)?EncryptedData.*?</(?:\w+:)?EncryptedData>", xml, re.S):
        algoritmo = re.search(r'Algorithm="([^"]+)"', bloco)
        alvo = re.search(r'CipherReference[^>]*URI="([^"]+)"', bloco)
        if algoritmo and algoritmo.group(1) in _FONTE_OFUSCADA:
            continue
        if alvo and re.search(r"\.(otf|ttf|woff2?)$", alvo.group(1), re.I):
            continue
        return True
    return False


def ebook_para_pdf(conteudo: bytes, tipo: str, nome: str = "") -> Convertido:
    if tipo == "epub" and _epub_tem_drm(conteudo):
        raise ImportacaoRecusada(
            "Esse livro tem proteção contra cópia (DRM), como os da Amazon e de várias lojas. "
            "O texto vem cifrado e não dá para ler. Use a versão sem proteção ou um PDF."
        )
    try:
        origem = pymupdf.open(stream=conteudo, filetype=tipo)
    except Exception as e:
        raise ImportacaoRecusada(
            "Não consegui abrir esse livro. Se ele veio do Kindle ou de outra loja com proteção, "
            "o arquivo é cifrado e não dá para ler."
        ) from e
    if origem.needs_pass or origem.is_encrypted:
        raise ImportacaoRecusada("Esse livro tem senha ou proteção contra cópia (DRM). Use a versão sem proteção.")
    origem.layout(rect=PAGINA, fontsize=11)
    sumario = origem.get_toc()
    meta = origem.metadata or {}
    titulo = (meta.get("title") or "").strip() or _titulo_do_nome(nome)
    autor = (meta.get("author") or "").strip()
    pdf = pymupdf.open("pdf", origem.convert_to_pdf())
    if sumario:
        try:
            pdf.set_toc([e[:3] for e in sumario if 1 <= e[2] <= len(pdf)])
        except Exception as e:  # sumário torto não impede de ler o livro
            logger.info("EPUB: sumário descartado (%s)", e)
    pdf.set_metadata({"title": titulo, "author": autor, "creator": "Echo"})
    return Convertido(pdf=pdf.tobytes(garbage=3, deflate=True), titulo=titulo, autor=autor, origem="epub")


# --- Página da web --------------------------------------------------------

def pagina_web_para_pdf(conteudo: bytes, url: str = "") -> Convertido:
    """Página de artigo → só o texto do artigo (sem menu, rodapé, anúncio)."""
    try:
        import trafilatura
    except ImportError as e:  # pragma: no cover
        raise ImportacaoRecusada("Leitura de páginas da web indisponível no servidor.") from e
    bruto = _decodificar(conteudo)
    corpo = trafilatura.extract(
        bruto, url=url or None, output_format="html", include_formatting=True,
        include_links=False, include_images=False, include_tables=True, favor_recall=True,
    )
    meta = trafilatura.extract_metadata(bruto, default_url=url or None)
    titulo = ((meta.title if meta else "") or "").strip()
    autor = ((meta.author if meta else "") or "").strip()
    if not corpo or len(re.sub(r"<[^>]+>", "", corpo).strip()) < 200:
        raise ImportacaoRecusada(
            "Não encontrei o texto dessa página. Ela pode exigir login, ou carregar o conteúdo só "
            "no navegador. Dá para copiar o texto e usar «Colar texto»."
        )
    corpo = re.sub(r"</?(html|body|doc|main)[^>]*>", "", corpo)
    corpo = re.sub(r"<(/?)head(\d)>", r"<\1h\2>", corpo)  # trafilatura às vezes escreve <head1>
    if titulo and titulo.lower() not in corpo[:400].lower():
        corpo = f"<h1>{_esc(titulo)}</h1>\n" + corpo
    return Convertido(pdf=diagramar_html(corpo, titulo, autor), titulo=titulo or _titulo_do_nome(url), autor=autor,
                      origem="web")


_NUVENS = {"drive.google.com": "Arquivo do Google Drive", "docs.google.com": "Documento do Google Docs",
           "1drv.ms": "Arquivo do OneDrive", "onedrive.live.com": "Arquivo do OneDrive",
           "dropbox.com": "Arquivo do Dropbox", "www.dropbox.com": "Arquivo do Dropbox"}
# Pedaços de URL que não dizem nada sobre o conteúdo
_SEM_SENTIDO = {"view", "edit", "open", "download", "content", "preview", "index", "uc", "s", "file", "d"}


def _titulo_do_nome(nome: str) -> str:
    if "://" in (nome or ""):
        url = urlparse(nome)
        host = (url.hostname or "").lower()
        if host in _NUVENS or host.endswith(".sharepoint.com"):
            return _NUVENS.get(host, "Arquivo do OneDrive")
        partes = [x for x in url.path.split("/") if x and x.lower() not in _SEM_SENTIDO]
        base = os.path.splitext(partes[-1])[0] if partes else host.removeprefix("www.")
    else:
        base = os.path.splitext(os.path.basename(nome or ""))[0]
    base = re.sub(r"[_\-]+", " ", base).strip()
    return base[:1].upper() + base[1:] if base else "Sem título"


# =========================================================================
# 3. OCR — foto de página e PDF escaneado
# =========================================================================
# O PyMuPDF traz o motor do Tesseract dentro; falta só o arquivo do idioma
# (`por.traineddata`, pacote `tesseract-ocr-por` na imagem).
#
# 🚨 O `pdfocr_tobytes` devolve a página com a imagem SEM compressão com
# perda: uma foto de 2400 px vira 5–10 MB POR PÁGINA, e um livro de 250
# páginas passaria de 1 GB. A camada de texto que o Tesseract escreve é
# exatamente o que se quer (cada palavra na posição dela, invisível); a
# imagem, não. Então a imagem é TROCADA pelo JPEG original, e o `garbage`
# do save joga a pesada fora.
#
# 🚨 A posição importa: o Echo acende a palavra lida em cima da página, e
# usa a caixa de cada palavra para isso. Por isso a página mantém a foto e
# o texto invisível por cima — e não uma página nova só de texto.

IDIOMAS_OCR = os.environ.get("ECHO_OCR_IDIOMAS", "por")
_LADO_MAXIMO_FOTO = 2600     # px — acima disso o OCR fica lento sem ganhar acerto
_DPI_RENDER_ESCANEADO = 250
_TEXTO_MINIMO_PAGINA = 25    # caracteres: abaixo disso a página é «só imagem»


@functools.lru_cache(maxsize=1)
def _tessdata() -> str | None:
    # Guardado: sem TESSDATA_PREFIX o PyMuPDF procura rodando um subprocesso,
    # e isto é chamado a cada envio.
    pasta = os.environ.get("TESSDATA_PREFIX")
    if pasta and os.path.isdir(pasta):
        return pasta
    try:
        return pymupdf.get_tessdata()
    except Exception:
        return None


def ocr_disponivel() -> bool:
    pasta = _tessdata()
    if not pasta:
        return False
    return all(os.path.exists(os.path.join(pasta, f"{i}.traineddata")) for i in IDIOMAS_OCR.split("+"))


def _exigir_ocr():
    if not ocr_disponivel():
        raise ImportacaoRecusada("A leitura de fotos ainda não está ligada no servidor.")


def preparar_foto(conteudo: bytes) -> tuple[bytes, int, int]:
    """Qualquer foto → JPEG em pé, RGB, no máximo 2.600 px no lado maior.

    🚨 Foto de celular vem DEITADA nos bytes e em pé só pela etiqueta EXIF de
    orientação. Sem `exif_transpose`, o OCR lê a página de lado e não acha
    palavra nenhuma.
    """
    from PIL import Image, ImageOps

    try:
        import pillow_heif

        pillow_heif.register_heif_opener()
    except ImportError:  # pragma: no cover
        pass
    try:
        img = Image.open(io.BytesIO(conteudo))
        img = ImageOps.exif_transpose(img)
    except Exception as e:
        raise ImportacaoRecusada("Não consegui abrir essa foto. Tente enviar em JPG ou PNG.") from e
    if img.mode not in ("RGB", "L"):
        fundo = Image.new("RGB", img.size, (255, 255, 255))
        if img.mode in ("RGBA", "LA", "P"):
            img = img.convert("RGBA")
            fundo.paste(img, mask=img.split()[-1])
            img = fundo
        else:
            img = img.convert("RGB")
    if max(img.size) > _LADO_MAXIMO_FOTO:
        img.thumbnail((_LADO_MAXIMO_FOTO, _LADO_MAXIMO_FOTO), Image.LANCZOS)
    saida = io.BytesIO()
    img.save(saida, "JPEG", quality=82, optimize=True)
    return saida.getvalue(), img.width, img.height


def _pagina_ocr_de_jpeg(jpeg: bytes, largura_px: int, dpi: int | None = None) -> pymupdf.Document:
    """JPEG → documento de UMA página: a foto + o texto invisível do OCR."""
    pix = pymupdf.Pixmap(jpeg)
    if dpi is None:
        # Página de livro tem ~15 cm de largura; tratar a foto assim dá ao
        # Tesseract a escala em que ele acerta mais (perto de 300 dpi).
        dpi = max(150, min(400, round(largura_px / 6.0)))
    pix.set_dpi(dpi, dpi)
    pdf = pymupdf.open("pdf", pix.pdfocr_tobytes(compress=True, language=IDIOMAS_OCR, tessdata=_tessdata()))
    pagina = pdf[0]
    imagens = pagina.get_images(full=True)
    if imagens:
        pagina.replace_image(imagens[0][0], stream=jpeg)
    return pymupdf.open("pdf", pdf.tobytes(garbage=4, deflate=True))


def fotos_para_pdf(fotos: list[bytes], ao_progredir: Progresso | None = None) -> Convertido:
    _exigir_ocr()
    saida = pymupdf.open()
    for i, foto in enumerate(fotos):
        jpeg, largura, _ = preparar_foto(foto)
        saida.insert_pdf(_pagina_ocr_de_jpeg(jpeg, largura))
        if ao_progredir:
            ao_progredir(i + 1, len(fotos))
    saida.set_metadata({"creator": "Echo"})
    return Convertido(pdf=saida.tobytes(garbage=4, deflate=True), origem="foto", paginas_ocr=len(fotos))


def paginas_sem_texto(doc: pymupdf.Document) -> list[int]:
    """Páginas que só existem como imagem (ou com o texto virado desenho).

    Página em branco de verdade (sem imagem e sem desenho) fica de fora: OCR
    nela só gasta tempo para achar nada.
    """
    faltam = []
    for i, p in enumerate(doc):
        if len(p.get_text("text").strip()) >= _TEXTO_MINIMO_PAGINA:
            continue
        if p.get_images() or len(p.get_drawings()) >= 50:
            faltam.append(i)
    return faltam


def pdf_com_ocr(conteudo: bytes, ao_progredir: Progresso | None = None) -> Convertido:
    """PDF → o mesmo PDF, com OCR SÓ nas páginas que são imagem.

    Página que já tem texto passa intacta (byte a byte): é o caso de quase
    todo PDF, e refazer por OCR só pioraria.
    """
    try:
        origem = pymupdf.open("pdf", conteudo)
    except Exception as e:
        raise ImportacaoRecusada("Não consegui abrir esse PDF. Ele pode estar corrompido.") from e
    if origem.needs_pass:
        raise ImportacaoRecusada("Esse PDF tem senha. Abra, salve sem senha e envie de novo.")
    meta = origem.metadata or {}
    convertido = Convertido(pdf=conteudo, titulo=(meta.get("title") or "").strip(),
                            autor=(meta.get("author") or "").strip(), origem="pdf")
    faltam = set(paginas_sem_texto(origem))
    if not faltam:
        return convertido
    if not ocr_disponivel():
        if len(faltam) == len(origem):
            _exigir_ocr()
        convertido.avisos.append(f"{len(faltam)} página(s) são imagem e ficaram sem leitura.")
        return convertido

    saida = pymupdf.open()
    feitas = 0
    for i in range(len(origem)):
        if i not in faltam:
            saida.insert_pdf(origem, from_page=i, to_page=i)
            continue
        pagina = origem[i]
        pix = pagina.get_pixmap(dpi=_DPI_RENDER_ESCANEADO)
        jpeg = pix.tobytes("jpeg", jpg_quality=80)
        # dpi tal que a página nova tenha o MESMO tamanho da original
        dpi = max(72, round(pix.width / (pagina.rect.width / 72)))
        saida.insert_pdf(_pagina_ocr_de_jpeg(jpeg, pix.width, dpi=dpi))
        feitas += 1
        if ao_progredir:
            ao_progredir(feitas, len(faltam))
    sumario = origem.get_toc()
    if sumario:
        try:
            saida.set_toc(sumario)
        except Exception:
            pass
    saida.set_metadata(origem.metadata or {})
    convertido.pdf = saida.tobytes(garbage=4, deflate=True)
    convertido.origem = "pdf_escaneado"
    convertido.paginas_ocr = feitas
    return convertido


# =========================================================================
# 4. CONVERTER — a porta única
# =========================================================================

def converter(arquivos: list[tuple[str, bytes]], ao_progredir: Progresso | None = None) -> Convertido:
    """Um ou mais arquivos → um PDF.

    Várias fotos viram UM documento (páginas na ordem enviada). Misturar foto
    com outro formato no mesmo envio é recusado — a ordem das páginas ficaria
    ambígua.
    """
    if not arquivos:
        raise ImportacaoRecusada("Nenhum arquivo enviado.")
    tipos = [detectar_tipo(nome, dados) for nome, dados in arquivos]
    if len(arquivos) > 1:
        if all(t == "imagem" for t in tipos):
            return fotos_para_pdf([d for _, d in arquivos], ao_progredir)
        raise ImportacaoRecusada("Para enviar vários arquivos de uma vez, todos precisam ser fotos. "
                                 "Livros e documentos vão um por vez.")
    nome, dados = arquivos[0]
    tipo = tipos[0]
    if tipo == "pdf":
        c = pdf_com_ocr(dados, ao_progredir)
    elif tipo == "imagem":
        c = fotos_para_pdf([dados], ao_progredir)
    elif tipo == "epub":
        c = ebook_para_pdf(dados, "epub", nome)
    elif tipo.startswith("ebook:"):
        c = ebook_para_pdf(dados, tipo.split(":", 1)[1], nome)
    elif tipo == "docx":
        c = docx_para_pdf(dados, nome)
    elif tipo == "html":
        c = pagina_web_para_pdf(dados, nome if "://" in nome else "")
    else:
        c = texto_para_pdf(_decodificar(dados), _titulo_do_nome(nome) if nome and "://" not in nome else "")
    if not c.titulo and c.origem != "foto":
        c.titulo = _titulo_do_nome(nome)
    return c


def acrescentar_paginas(pdf_atual: bytes, novo: Convertido) -> tuple[bytes, int]:
    """Põe as páginas de `novo` no FIM do livro. Devolve (pdf, páginas antes).

    Serve ao livro físico lido aos poucos: fotografa o capítulo de hoje e ele
    entra depois do de ontem. Só acrescenta no fim — nunca insere no meio —
    porque o progresso de leitura e os marcadores apontam para o número do
    trecho, e inserir no meio deslocaria tudo o que já foi lido.
    """
    doc = pymupdf.open("pdf", pdf_atual)
    antes = len(doc)
    doc.insert_pdf(pymupdf.open("pdf", novo.pdf))
    return doc.tobytes(garbage=3, deflate=True), antes


# =========================================================================
# 5. BAIXAR POR LINK — com trava contra o servidor ser usado de proxy
# =========================================================================
# 🚨 SSRF: o servidor do Echo vive na rede `coolify`, ao lado do banco, do
# Coolify e do resto da casa. Baixar «qualquer URL» sem trava deixaria
# alguém pedir `http://coolify:8080/...` ou `http://169.254.169.254/` e
# receber a resposta no lugar do livro. Regra: só http/https, só portas
# 80/443, e TODO endereço resolvido tem de ser público — conferido de novo
# a cada redirecionamento.
# Limite conhecido: entre a checagem e a conexão o DNS pode mudar (DNS
# rebinding). O cadastro é fechado e só há contas de confiança; registrado
# aqui para quem for abrir o cadastro.

LIMITE_DOWNLOAD = int(os.environ.get("ECHO_LIMITE_DOWNLOAD_MB", "100")) * 1024 * 1024
_UA = "Mozilla/5.0 (compatible; EchoLeitor/1.0; +https://echo.hovio.com.br)"


def _garantir_publico(url: str) -> None:
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise ImportacaoRecusada("O link precisa começar com http:// ou https://.")
    if p.port not in (None, 80, 443):
        raise ImportacaoRecusada("Esse link usa uma porta que o Echo não acessa.")
    try:
        enderecos = {info[4][0] for info in socket.getaddrinfo(p.hostname, p.port or 443, proto=socket.IPPROTO_TCP)}
    except socket.gaierror as e:
        raise ImportacaoRecusada("Não encontrei esse endereço. Confira o link.") from e
    for endereco in enderecos:
        ip = ipaddress.ip_address(endereco.split("%", 1)[0])
        if not ip.is_global:
            raise ImportacaoRecusada("Esse link aponta para um endereço interno, que o Echo não acessa.")


def link_direto(url: str) -> str:
    """Link de compartilhamento das nuvens → link que entrega o ARQUIVO.

    O link que a pessoa copia do Drive/OneDrive/Dropbox abre uma página de
    visualização, não o arquivo. Cada um tem a sua forma de pedir o download.
    """
    url = url.strip()
    p = urlparse(url)
    host = (p.hostname or "").lower()

    if host in ("drive.google.com", "docs.google.com", "drive.usercontent.google.com"):
        m = re.search(r"/d/([A-Za-z0-9_-]{10,})", p.path)
        ident = m.group(1) if m else (parse_qs(p.query).get("id") or [""])[0]
        if host == "docs.google.com" and m:
            if p.path.startswith("/document/"):
                return f"https://docs.google.com/document/d/{ident}/export?format=pdf"
            if p.path.startswith("/presentation/"):
                return f"https://docs.google.com/presentation/d/{ident}/export/pdf"
            if p.path.startswith("/spreadsheets/"):
                raise ImportacaoRecusada("Planilha não é coisa de ouvir. Dá para ler documentos, livros e PDFs.")
        if ident:
            return f"https://drive.usercontent.google.com/download?id={ident}&export=download&confirm=t"
        if "/folders/" in p.path:
            raise ImportacaoRecusada("Esse link é de uma PASTA do Drive. Abra o arquivo e copie o link dele.")
        return url

    if host.endswith("dropbox.com"):
        q = parse_qs(p.query)
        q["dl"] = ["1"]
        return urlunparse(p._replace(query=urlencode({k: v[0] for k, v in q.items()})))

    if host in ("1drv.ms", "onedrive.live.com") or host.endswith(".1drv.com"):
        # API de compartilhamento: «u!» + base64url do link, sem o «=» do fim.
        codigo = base64.urlsafe_b64encode(url.encode()).decode().rstrip("=")
        return f"https://api.onedrive.com/v1.0/shares/u!{codigo}/root/content"

    if host.endswith(".sharepoint.com"):
        q = parse_qs(p.query)
        q["download"] = ["1"]
        return urlunparse(p._replace(query=urlencode({k: v[0] for k, v in q.items()})))

    return url


def _nome_do_cabecalho(cabecalho: str) -> str:
    m = re.search(r"filename\*=(?:UTF-8'')?([^;]+)", cabecalho or "", re.I)
    if m:
        from urllib.parse import unquote

        return unquote(m.group(1).strip().strip('"'))
    m = re.search(r'filename="?([^";]+)"?', cabecalho or "", re.I)
    return m.group(1).strip() if m else ""


def baixar(url: str) -> tuple[str, bytes, str]:
    """Baixa o link. Devolve (nome sugerido, bytes, url final)."""
    import httpx

    original = url.strip()
    url = link_direto(original)
    nuvem = url != original
    for _ in range(6):
        _garantir_publico(url)
        try:
            with httpx.Client(follow_redirects=False, timeout=httpx.Timeout(30, connect=10),
                              headers={"User-Agent": _UA, "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.5"}) as cliente:
                with cliente.stream("GET", url) as r:
                    if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                        url = urljoin(url, r.headers["location"])
                        continue
                    if r.status_code in (401, 403):
                        raise ImportacaoRecusada(
                            "Esse link pede login. Compartilhe como «qualquer pessoa com o link» e tente de novo."
                            if nuvem else "Essa página pede login, então o Echo não consegue abrir. "
                            "Dá para copiar o texto e usar «Colar texto».")
                    if r.status_code == 404:
                        raise ImportacaoRecusada("Esse link não existe mais (erro 404). Confira o endereço.")
                    if r.status_code >= 400:
                        raise ImportacaoRecusada(f"O site respondeu com erro ({r.status_code}). Tente mais tarde.")
                    tamanho = int(r.headers.get("content-length") or 0)
                    if tamanho > LIMITE_DOWNLOAD:
                        raise ImportacaoRecusada("Esse arquivo passa de 100 MB, o limite do Echo.")
                    partes, total = [], 0
                    for pedaco in r.iter_bytes():
                        total += len(pedaco)
                        if total > LIMITE_DOWNLOAD:
                            raise ImportacaoRecusada("Esse arquivo passa de 100 MB, o limite do Echo.")
                        partes.append(pedaco)
                    dados = b"".join(partes)
                    nome = _nome_do_cabecalho(r.headers.get("content-disposition", "")) or url
                    tipo_http = r.headers.get("content-type", "").lower()
        except httpx.HTTPError as e:
            raise ImportacaoRecusada("Não consegui baixar esse link. Confira o endereço ou tente mais tarde.") from e
        if nuvem and "text/html" in tipo_http and b"%PDF" not in dados[:1024]:
            # A nuvem devolveu a PÁGINA de login/visualização, não o arquivo.
            raise ImportacaoRecusada(
                "O arquivo não está aberto para quem tem o link. No Drive/OneDrive/Dropbox, "
                "compartilhe como «qualquer pessoa com o link» e copie o link de novo."
            )
        if "text/html" in tipo_http and not nome.lower().endswith((".html", ".htm")):
            nome = url  # para `detectar_tipo` tratar como página
        return nome, dados, url
    raise ImportacaoRecusada("Esse link redireciona demais. Abra no navegador e copie o endereço final.")
