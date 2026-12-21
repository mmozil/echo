"""Confere o OCR de ponta a ponta — roda no BUILD da imagem e falha o build.

Por que no build: o OCR depende de um arquivo de idioma do Tesseract
(`por.traineddata`) que vem do apt, num caminho que muda com a versão do
Debian. Se o caminho mudar, o Echo continuaria subindo e só a primeira foto
de alguém diria «leitura de fotos não está ligada». Aqui o build quebra antes.

O que faz: desenha uma página com texto em português, vira foto JPEG (como a
do celular), passa por `importar.converter` e exige ler as palavras de volta.
Também confere o peso: a página tem de sair com o JPEG, não com o raster cru.

Uso: python scripts/conferir_ocr.py
"""

import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

import pymupdf  # noqa: E402

from src import importar  # noqa: E402

LINHAS = [
    "Manso e humilde de coração",
    "Ele não é rápido em condenar,",
    "mas é rápido em acolher a quem se achega.",
]
PALAVRAS = ["humilde", "coração", "condenar", "acolher"]


def pagina_fotografada() -> bytes:
    doc = pymupdf.open()
    pagina = doc.new_page(width=420, height=595)
    for i, linha in enumerate(LINHAS):
        pagina.insert_text((40, 120 + i * 28), linha, fontsize=15, fontname="helv")
    pix = pagina.get_pixmap(dpi=220)
    return pix.tobytes("jpeg", jpg_quality=85)


def main() -> int:
    if not importar.ocr_disponivel():
        print(f"FALHOU: sem tessdata para «{importar.IDIOMAS_OCR}» (TESSDATA_PREFIX={os.environ.get('TESSDATA_PREFIX')})")
        return 1
    foto = pagina_fotografada()
    t0 = time.monotonic()
    convertido = importar.converter([("pagina.jpg", foto)])
    gasto = time.monotonic() - t0
    texto = pymupdf.open("pdf", convertido.pdf)[0].get_text().lower()
    faltam = [p for p in PALAVRAS if p not in texto]
    print(f"OCR: {gasto:.1f} s · foto {len(foto) // 1024} KB → PDF {len(convertido.pdf) // 1024} KB")
    print("texto lido:", " ".join(texto.split())[:200])
    if faltam:
        print("FALHOU: não leu", faltam)
        return 1
    if len(convertido.pdf) > len(foto) * 1.6 + 60_000:
        print("FALHOU: o PDF ficou pesado demais — a troca pela foto JPEG não aconteceu")
        return 1
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
