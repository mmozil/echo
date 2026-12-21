"""IA sobre o livro: resumo, perguntar ao livro, quiz e podcast.

=========================================================================
COMO FUNCIONA  (ler antes de mexer)

Uma chamada ao modelo da Anthropic pelo SDK oficial (`anthropic`), com o
TEXTO DO LIVRO inteiro (ou do trecho escolhido) no prompt de sistema. Não há
banco vetorial nem busca: o contexto do modelo é de 1 milhão de tokens, e um
livro comum (≈ 300 páginas) dá ≈ 150 mil. Com o texto inteiro à frente o
modelo responde com o livro todo em mente — a busca por trechos erra
exatamente nas perguntas que valem («qual a ideia central?»).

🚨 O texto do livro vai MARCADO COM A PÁGINA («[página 12]») e as instruções
exigem citar a página. É o que separa «o livro diz» de «o modelo acha»: a
pessoa confere na hora, e a tela leva direto à página citada.

🚨 O livro fica num bloco com `cache_control`: a segunda pergunta sobre o
mesmo livro, dentro de 5 minutos, lê o livro do cache (~10% do preço).
Nada que muda por chamada (pergunta, data) vai ANTES dele — qualquer byte
diferente no começo invalida o cache inteiro.

Sem chave (ECHO_IA_CHAVE ou ANTHROPIC_API_KEY) a IA fica DESLIGADA: as rotas
respondem 503 com frase, e o resto do Echo segue igual.
=========================================================================
"""

from __future__ import annotations

import json
import logging
import os
import re

logger = logging.getLogger("echo.ia")

MODELO = os.environ.get("ECHO_IA_MODELO", "claude-opus-5-5")
ESFORCO = os.environ.get("ECHO_IA_ESFORCO", "medium")
# Teto do texto enviado: ~600 mil tokens. Acima disso a pessoa escolhe um
# capítulo — cortar em silêncio faria o resumo do «livro» ignorar o final.
LIMITE_CARACTERES = int(os.environ.get("ECHO_IA_LIMITE_CARACTERES", "2400000"))

# Modelos que aceitam o `fallbacks` do servidor: se o modelo principal recusar
# por política (falso positivo de classificador), o próprio servidor refaz a
# chamada num modelo de reserva, na mesma requisição.
_COM_RESERVA = {"claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"}

_cliente = None


class IaIndisponivel(Exception):
    """A IA não pode responder agora — a mensagem é para a pessoa."""


def _chave() -> str:
    return os.environ.get("ECHO_IA_CHAVE") or os.environ.get("ANTHROPIC_API_KEY") or ""


def ia_ligada() -> bool:
    return bool(_chave())


def _client():
    global _cliente
    if _cliente is None:
        import anthropic

        _cliente = anthropic.AsyncAnthropic(api_key=_chave(), max_retries=2, timeout=300.0)
    return _cliente


# --- Texto ------------------------------------------------------------------

_ESCOPO = re.compile(r"^paginas:(\d{1,5})-(\d{1,5})$")


def ler_escopo(escopo: str) -> tuple[int, int] | None:
    """«livro» → None (tudo); «paginas:3-10» → (3, 10). Outro valor: erro."""
    escopo = (escopo or "livro").strip()
    if escopo == "livro":
        return None
    m = _ESCOPO.match(escopo)
    if not m or int(m.group(1)) > int(m.group(2)) or int(m.group(1)) < 1:
        raise ValueError("Escopo inválido: use «livro» ou «paginas:INÍCIO-FIM».")
    return int(m.group(1)), int(m.group(2))


def montar_texto(chunks: list[dict], faixa: tuple[int, int] | None) -> str:
    """O texto com a marca da página sempre que ela muda."""
    partes, pagina = [], None
    for c in chunks:
        p = c["page_number"]
        if faixa and not (faixa[0] <= p <= faixa[1]):
            continue
        if p != pagina:
            partes.append(f"\n[página {p}]\n")
            pagina = p
        partes.append(c["text_content"])
    texto = "\n".join(partes).strip()
    if not texto:
        raise IaIndisponivel("Não há texto nesse trecho.")
    if len(texto) > LIMITE_CARACTERES:
        raise IaIndisponivel("O livro é grande demais para a IA ler de uma vez. Escolha um capítulo.")
    return texto


INSTRUCOES = """Você ajuda uma pessoa a estudar um livro que ela está lendo e ouvindo.
O texto do livro vem abaixo, com a marca [página N] antes de cada página.

Regras:
- Responda em português do Brasil, a menos que a pessoa escreva em outro idioma.
- Baseie-se SÓ no texto do livro. Se a resposta não está nele, diga isso com
  todas as letras, em vez de completar com o que você sabe de fora.
- Cite a página de onde tirou cada ideia, no formato (p. 12) ou (p. 12–14).
- Seja direto: frases curtas, sem introdução sobre o que vai fazer."""


def _sistema(titulo: str, texto: str) -> list[dict]:
    # 🚨 Ordem fixa e nada variável antes do livro: é o prefixo que o cache casa.
    return [
        {"type": "text", "text": INSTRUCOES},
        {"type": "text", "text": f"Livro: {titulo}\n\n{texto}", "cache_control": {"type": "ephemeral"}},
    ]


async def _chamar(titulo: str, texto: str, pedido: str, schema: dict | None = None,
                  max_tokens: int = 16000) -> str | dict:
    if not ia_ligada():
        raise IaIndisponivel("A IA ainda não está ligada neste servidor.")
    import anthropic

    output_config: dict = {"effort": ESFORCO}
    if schema:
        output_config["format"] = {"type": "json_schema", "schema": schema}
    kwargs: dict = dict(
        model=MODELO, max_tokens=max_tokens, output_config=output_config,
        system=_sistema(titulo, texto), messages=[{"role": "user", "content": pedido}],
    )
    if MODELO in _COM_RESERVA:
        kwargs["betas"] = ["server-side-fallback-2026-07-01"]
        kwargs["fallbacks"] = "default"
    try:
        # Streaming porque o livro é longo: evita o prazo de uma requisição
        # única segurando a conexão enquanto o modelo lê 150 mil tokens.
        async with _client().beta.messages.stream(**kwargs) as fluxo:
            msg = await fluxo.get_final_message()
    except anthropic.RateLimitError as e:
        raise IaIndisponivel("A IA está ocupada agora. Tente de novo em um minuto.") from e
    except anthropic.APIConnectionError as e:
        raise IaIndisponivel("Não consegui falar com a IA. Tente de novo.") from e
    except anthropic.APIStatusError as e:
        logger.error("IA %s: %s", e.status_code, getattr(e, "message", e))
        raise IaIndisponivel("A IA devolveu um erro. Tente de novo mais tarde.") from e

    uso = msg.usage
    logger.info("IA %s — entrada=%s cache_lido=%s cache_gravado=%s saida=%s parada=%s",
                msg.model, uso.input_tokens, getattr(uso, "cache_read_input_tokens", 0),
                getattr(uso, "cache_creation_input_tokens", 0), uso.output_tokens, msg.stop_reason)
    if msg.stop_reason == "refusal":
        raise IaIndisponivel("A IA não quis responder a esse pedido.")
    if msg.stop_reason == "max_tokens":
        raise IaIndisponivel("A resposta ficou longa demais. Escolha um trecho menor do livro.")
    texto_resposta = "".join(b.text for b in msg.content if b.type == "text").strip()
    if not schema:
        return texto_resposta
    try:
        return json.loads(texto_resposta)
    except json.JSONDecodeError as e:
        raise IaIndisponivel("A IA devolveu uma resposta incompleta. Tente de novo.") from e


# --- Os quatro usos -----------------------------------------------------------

async def resumo(titulo: str, texto: str, rotulo: str) -> str:
    return await _chamar(titulo, texto, (
        f"Faça um resumo de {rotulo}.\n"
        "Formato (markdown):\n"
        "1. Um parágrafo de 3 a 5 frases com a ideia central.\n"
        "2. «## Ideias principais»: de 5 a 10 tópicos, cada um com a página.\n"
        "3. «## Para guardar»: 3 frases curtas que valem lembrar, com a página."
    ), max_tokens=8000)


_SCHEMA_RESPOSTA = {
    "type": "object",
    "properties": {
        "resposta": {"type": "string"},
        "paginas": {"type": "array", "items": {"type": "integer"}},
        "no_livro": {"type": "boolean"},
    },
    "required": ["resposta", "paginas", "no_livro"],
    "additionalProperties": False,
}


async def perguntar(titulo: str, texto: str, pergunta: str, historico: list[dict]) -> dict:
    conversa = ""
    for item in historico[-6:]:
        conversa += f"Pergunta anterior: {item.get('pergunta', '')}\nResposta: {item.get('resposta', '')}\n\n"
    return await _chamar(titulo, texto, (
        (f"Conversa até aqui:\n{conversa}\n" if conversa else "")
        + f"Pergunta: {pergunta}\n\n"
        "Responda em até 3 parágrafos curtos, com as páginas citadas no texto. "
        "Em «paginas», liste as páginas usadas. «no_livro» é false se o livro não "
        "responde à pergunta."
    ), schema=_SCHEMA_RESPOSTA, max_tokens=4000)


_SCHEMA_QUIZ = {
    "type": "object",
    "properties": {
        "perguntas": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "pergunta": {"type": "string"},
                    "opcoes": {"type": "array", "items": {"type": "string"}},
                    "correta": {"type": "integer"},
                    "explicacao": {"type": "string"},
                    "pagina": {"type": "integer"},
                },
                "required": ["pergunta", "opcoes", "correta", "explicacao", "pagina"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["perguntas"],
    "additionalProperties": False,
}


async def quiz(titulo: str, texto: str, rotulo: str, quantas: int = 8) -> dict:
    dados = await _chamar(titulo, texto, (
        f"Crie {quantas} perguntas de múltipla escolha sobre {rotulo}, para a pessoa "
        "testar se entendeu. Cada uma com 4 opções plausíveis, só uma certa. "
        "«correta» é o índice (0 a 3) da opção certa. «explicacao» diz em uma frase "
        "por que ela está certa. «pagina» é onde o livro trata disso. Misture "
        "perguntas sobre ideias centrais e sobre detalhes que importam; varie a "
        "posição da opção certa."
    ), schema=_SCHEMA_QUIZ, max_tokens=8000)
    # A estrutura é garantida pelo esquema; o resto se confere aqui.
    validas = [p for p in dados["perguntas"]
               if len(p["opcoes"]) >= 2 and 0 <= p["correta"] < len(p["opcoes"])]
    if not validas:
        raise IaIndisponivel("A IA não montou perguntas válidas. Tente de novo.")
    return {"perguntas": validas}


_SCHEMA_PODCAST = {
    "type": "object",
    "properties": {
        "titulo": {"type": "string"},
        "falas": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"quem": {"type": "string", "enum": ["A", "B"]}, "texto": {"type": "string"}},
                "required": ["quem", "texto"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["titulo", "falas"],
    "additionalProperties": False,
}


async def roteiro_podcast(titulo: str, texto: str, rotulo: str) -> dict:
    dados = await _chamar(titulo, texto, (
        f"Escreva o roteiro de um podcast de 6 a 8 minutos (900 a 1.200 palavras) sobre {rotulo}, "
        "com duas pessoas conversando: A (Francisca) conduz e pergunta; B (Antônio) explica. "
        "Tom de conversa entre amigos que leram o livro, natural e sem jargão. Comece direto no "
        "assunto, sem vinheta. Cada fala tem de 1 a 4 frases. Não cite páginas em voz alta. "
        "Escreva por extenso o que é lido (números, siglas), porque o texto vai virar voz."
    ), schema=_SCHEMA_PODCAST, max_tokens=8000)
    falas = [f for f in dados["falas"] if f["texto"].strip()]
    if len(falas) < 4:
        raise IaIndisponivel("A IA não montou um roteiro completo. Tente de novo.")
    return {"titulo": dados["titulo"], "falas": falas}


VOZES_PODCAST = {"A": "pt-BR-FranciscaNeural", "B": "pt-BR-AntonioNeural"}


async def gravar_podcast(falas: list[dict], destino: str) -> int:
    """Fala cada linha com a voz de quem fala e emenda num MP3 só.

    O MP3 do Edge é CBR de 48 kbps sem cabeçalho de arquivo: emendar os bytes
    dá um MP3 válido (é como o próprio tts_service emenda os pedaços).
    Devolve a duração em milissegundos.
    """
    from src.tts_service import _BYTES_POR_SEGUNDO_EDGE, _falar_com_prazo, _gravar_atomico

    partes = []
    for fala in falas:
        audio, _ = await _falar_com_prazo(fala["texto"], VOZES_PODCAST[fala["quem"]], "+0%", "+0Hz")
        partes.append(audio)
    dados = b"".join(partes)
    _gravar_atomico(destino, dados)
    return int(len(dados) / _BYTES_POR_SEGUNDO_EDGE * 1000)
