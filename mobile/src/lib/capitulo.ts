// Em que capítulo está um TRECHO — e não uma página.
//
// 🚨 Num livro que o Echo diagramou (Word, EPUB, texto colado), dois capítulos
//    curtos cabem na mesma página. Pela página, o player dizia «Capítulo 2»
//    ainda lendo o 1, e o timer «fim do capítulo» parava no lugar errado.
//    Desde 21/12/2026 o servidor começa um trecho novo em cada título do
//    sumário, então o capítulo começa no trecho cujo texto abre com o título.
//    Sem achar o título, vale a página (o comportamento antigo).
import type { Chunk, TocItem } from './api';

const normal = (t: string) =>
  String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();

/** Para cada entrada do sumário, o índice do trecho onde ela começa (ou null). */
export function mapearSumario(toc: TocItem[] | undefined, chunks: Chunk[] | undefined): number[] | null {
  if (!toc?.length || !chunks?.length) return null;
  const mapa: number[] = [];
  let desde = 0;
  for (const e of toc) {
    const pag = Number(e.page) || 1;
    const tit = normal(e.title).slice(0, 60);
    let primeiroDaPagina = -1;
    let achado = -1;
    for (let j = desde; j < chunks.length; j++) {
      const c = chunks[j];
      if (c.page < pag) continue;
      if (c.page > pag && primeiroDaPagina >= 0) break;
      if (primeiroDaPagina < 0) primeiroDaPagina = j;
      if (tit && normal(c.text).startsWith(tit)) { achado = j; break; }
    }
    const k = achado >= 0 ? achado : primeiroDaPagina;
    if (k < 0) return null;   // sumário e trechos não batem: fica a página
    mapa.push(k);
    desde = k;
  }
  return mapa;
}

/** Índice no sumário do capítulo que contém o trecho `idx` (-1 = antes do 1º). */
export function capituloDoTrecho(
  toc: TocItem[] | undefined, chunks: Chunk[] | undefined, mapa: number[] | null, idx: number,
): number {
  if (!toc?.length || !chunks?.length) return -1;
  if (mapa && mapa.length === toc.length) {
    for (let i = mapa.length - 1; i >= 0; i--) if (mapa[i] <= idx) return i;
    return -1;
  }
  const pagina = chunks[idx]?.page ?? 1;
  for (let i = toc.length - 1; i >= 0; i--) if (toc[i].page <= pagina) return i;
  return -1;
}

/** Faixa de páginas do capítulo `i` — o «escopo» que a IA aceita. */
export function faixaDoCapitulo(toc: TocItem[], i: number, totalPaginas: number): [number, number] | null {
  if (i < 0 || !toc[i]) return null;
  const ini = Number(toc[i].page) || 1;
  let fim = totalPaginas;
  for (let j = i + 1; j < toc.length; j++) {
    const p = Number(toc[j].page) || 0;
    if (p > ini) { fim = p - 1; break; }
  }
  return [ini, Math.max(ini, fim)];
}
