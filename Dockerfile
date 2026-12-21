FROM python:3.13-slim

WORKDIR /app

# tesseract-ocr-por: SÓ o arquivo do idioma português. O motor do Tesseract já
# vem dentro do PyMuPDF — não precisa do programa `tesseract` instalado.
# O caminho do arquivo muda com a versão do Debian (4.00/ ou 5/), por isso o
# link fixo em /usr/local/share/tessdata: o código lê sempre o mesmo lugar.
RUN apt-get update && apt-get install -y --no-install-recommends curl tesseract-ocr-por \
    && por="$(find /usr/share/tesseract-ocr -name por.traineddata | head -n1)" \
    && test -n "$por" \
    && ln -s "$(dirname "$por")" /usr/local/share/tessdata \
    && rm -rf /var/lib/apt/lists/*

# Um núcleo por OCR: o servidor é compartilhado, e o Echo já faz um OCR por vez.
ENV TESSDATA_PREFIX=/usr/local/share/tessdata \
    OMP_THREAD_LIMIT=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# 🚨 Falha o BUILD se o OCR não ler uma página de teste — melhor que subir e a
# primeira foto de alguém descobrir. Ver scripts/conferir_ocr.py.
RUN python scripts/conferir_ocr.py

RUN mkdir -p /app/data/uploads /app/data/audio

EXPOSE 8095

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
    CMD curl -f http://localhost:8095/api/health || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8095"]
