// Ouvir sem internet — o áudio de cada trecho baixado para o aparelho.
//
// Um livro baixado é uma pasta `echo/<id>/` com os MP3 dos trechos e um
// `livro.json` (manifesto): a voz usada, as marcações de tempo de cada trecho
// (o destaque da frase depende delas) e o detalhe do livro e o sumário — para
// abrir e tocar sem rede nenhuma.
//
// 🚨 O áudio baixado é de UMA voz. Trocar a voz depois não apaga nada: o
//    player usa o arquivo só se a voz bate; senão vai à rede, como antes.
import * as FS from 'expo-file-system/legacy';
import { audioUrl, authHeaders, getChunkAudio, type DocDetail, type TocItem } from './api';

type Marcas = Array<{ offset_ms: number; duration_ms: number; text: string }>;

export type Manifesto = {
  versao: 1;
  docId: string;
  titulo: string;
  voz: string;
  total: number;
  trechos: Record<number, { arquivo: string; marcas: Marcas }>;
  detalhe?: DocDetail;
  sumario?: TocItem[];
  atualizado: string;
};

const RAIZ = `${FS.documentDirectory}echo/`;
const pasta = (docId: string) => `${RAIZ}${docId}/`;
const arquivoManifesto = (docId: string) => `${pasta(docId)}livro.json`;

// Manifesto em memória: o player consulta a cada trecho, e ler o disco a
// cada vez custaria mais que o próprio áudio local economiza.
const _cache = new Map<string, Manifesto | null>();

export async function lerManifesto(docId: string): Promise<Manifesto | null> {
  if (_cache.has(docId)) return _cache.get(docId)!;
  try {
    const info = await FS.getInfoAsync(arquivoManifesto(docId));
    if (!info.exists) { _cache.set(docId, null); return null; }
    const m = JSON.parse(await FS.readAsStringAsync(arquivoManifesto(docId))) as Manifesto;
    _cache.set(docId, m);
    return m;
  } catch {
    _cache.set(docId, null);
    return null;
  }
}

async function gravarManifesto(m: Manifesto) {
  m.atualizado = new Date().toISOString();
  _cache.set(m.docId, m);
  await FS.writeAsStringAsync(arquivoManifesto(m.docId), JSON.stringify(m));
}

/** O trecho no aparelho, se baixado NESTA voz. */
export async function trechoLocal(docId: string, idx: number, voz: string) {
  const m = await lerManifesto(docId);
  const t = m && m.voz === voz ? m.trechos[idx] : undefined;
  if (!t) return null;
  return { uri: `${pasta(docId)}${t.arquivo}`, marcas: t.marcas };
}

export type EstadoBaixado = { baixados: number; total: number; voz: string } | null;

export async function estadoDoLivro(docId: string): Promise<EstadoBaixado> {
  const m = await lerManifesto(docId);
  if (!m) return null;
  return { baixados: Object.keys(m.trechos).length, total: m.total, voz: m.voz };
}

/** Livros com algo baixado — a biblioteca mostra estes quando a rede cai. */
export async function livrosBaixados(): Promise<Manifesto[]> {
  try {
    const info = await FS.getInfoAsync(RAIZ);
    if (!info.exists) return [];
    const ids = await FS.readDirectoryAsync(RAIZ);
    const lista = await Promise.all(ids.map(id => lerManifesto(id)));
    return lista.filter((m): m is Manifesto => !!m && Object.keys(m.trechos).length > 0);
  } catch {
    return [];
  }
}

/** Guarda o detalhe e o sumário de um livro JÁ baixado — para abrir sem rede. */
export async function guardarDetalhe(docId: string, detalhe: DocDetail, sumario?: TocItem[]) {
  const m = await lerManifesto(docId);
  if (!m) return;
  m.detalhe = detalhe;
  if (sumario) m.sumario = sumario;
  m.titulo = detalhe.document.title;
  // Páginas acrescentadas depois do download: o total cresce, e a tela mostra
  // «x de y» em vez de dizer que o livro inteiro está no iPhone.
  m.total = detalhe.chunks.length;
  await gravarManifesto(m);
}

export async function apagarBaixado(docId: string) {
  _cache.delete(docId);
  await FS.deleteAsync(pasta(docId), { idempotent: true });
}

// Um download por vez no app inteiro: dois livros baixando juntos dividiriam
// a banda e o servidor (que gera a voz na hora do pedido).
type EmCurso = { docId: string; cancelar: boolean; apagado: boolean };
let _emCurso: EmCurso | null = null;
const _ouvintes = new Set<(docId: string, baixados: number, total: number, fim?: string) => void>();

export function ouvirDownload(fn: (docId: string, baixados: number, total: number, fim?: string) => void) {
  _ouvintes.add(fn);
  return () => { _ouvintes.delete(fn); };
}

export function baixandoAgora() { return _emCurso?.docId ?? null; }

/** `apagado`: a pasta vai sumir (apagar o livro ou o download) — o download
 *  termina calado, sem gravar manifesto nem avisar «sem conexão». */
export function cancelarDownload(apagado = false) {
  if (!_emCurso) return;
  _emCurso.cancelar = true;
  if (apagado) _emCurso.apagado = true;
}

// 🚨 O servidor GERA a voz na hora para trecho nunca ouvido — num livro novo
//    um trecho pode passar dos 30 s do padrão do axios. Prazo de 2 min e três
//    tentativas por trecho: um soluço não derruba o download inteiro.
const PRAZO_TRECHO_MS = 120_000;
const TENTATIVAS = 3;

/** true = baixou; false = parou porque cancelaram. */
async function baixarTrecho(docId: string, idx: number, voz: string, m: Manifesto, estado: EmCurso) {
  const nome = `${idx}.mp3`;
  const destino = `${pasta(docId)}${nome}`;
  let erro: any = null;
  for (let t = 1; t <= TENTATIVAS; t++) {
    if (estado.cancelar) return false;   // «parar» vale entre as tentativas, não só entre trechos
    try {
      const a = await getChunkAudio(docId, idx, voz, PRAZO_TRECHO_MS);
      const r = await FS.downloadAsync(audioUrl(a.audio_url), destino, { headers: authHeaders() });
      if (r.status !== 200) {
        // O corpo do erro ficou no disco com nome de MP3: apaga para não ocupar espaço.
        await FS.deleteAsync(destino, { idempotent: true }).catch(() => {});
        throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      }
      m.trechos[idx] = { arquivo: nome, marcas: a.boundaries };
      return true;
    } catch (e: any) {
      erro = e;
      // 4xx não muda tentando de novo (e um 401 mandaria ao login a cada tentativa)
      // — menos 408 (prazo) e 429 (excesso de pedidos), que passam esperando.
      const st = e?.response?.status ?? e?.status;
      if (st >= 400 && st < 500 && st !== 408 && st !== 429) break;
      if (t < TENTATIVAS) await new Promise(ok => setTimeout(ok, 1500 * t));
    }
  }
  if (estado.cancelar) return false;   // pararam enquanto a última tentativa falhava
  throw erro;
}

/**
 * Baixa o áudio do livro inteiro na voz pedida. Retoma de onde parou: trecho
 * já baixado nesta voz não baixa de novo. Devolve a frase final para a tela.
 */
export async function baixarLivro(detalhe: DocDetail, voz: string, sumario?: TocItem[]): Promise<string> {
  const docId = detalhe.document.id;
  if (_emCurso) return 'Já há um livro baixando. Espere terminar.';
  // 🚨 Os trabalhadores olham ESTE objeto, nunca `_emCurso`: o `finally`
  //    zera o global, e um trabalhador que lesse `_emCurso?.cancelar` veria
  //    `undefined` e seguiria baixando depois do fim.
  const estado: EmCurso = { docId, cancelar: false, apagado: false };
  _emCurso = estado;
  const avisar = (b: number, t: number, fim?: string) => _ouvintes.forEach(fn => { try { fn(docId, b, t, fim); } catch {} });
  try {
    await FS.makeDirectoryAsync(pasta(docId), { intermediates: true });
    let m = await lerManifesto(docId);
    if (!m || m.voz !== voz) {
      // Voz diferente: o que havia não serve. Recomeça limpo.
      if (m) { await FS.deleteAsync(pasta(docId), { idempotent: true }); await FS.makeDirectoryAsync(pasta(docId), { intermediates: true }); }
      m = { versao: 1, docId, titulo: detalhe.document.title, voz, total: detalhe.chunks.length,
            trechos: {}, atualizado: '' };
    }
    m.total = detalhe.chunks.length;
    m.detalhe = detalhe;
    if (sumario) m.sumario = sumario;
    await gravarManifesto(m);

    const faltam = detalhe.chunks.map(c => c.index).filter(i => !m!.trechos[i]);
    let feitos = m.total - faltam.length;
    avisar(feitos, m.total);

    // Três de cada vez: o servidor gera a voz na hora para o que ainda não
    // existe, e mais que isso só empilha pedidos no mesmo processo.
    let pos = 0;
    let falha: any = null;
    const trabalhador = async () => {
      while (pos < faltam.length && !estado.cancelar) {
        const idx = faltam[pos++];
        try {
          if (!(await baixarTrecho(docId, idx, voz, m!, estado))) break;
          feitos += 1;
          avisar(feitos, m!.total);
          if (feitos % 5 === 0) await gravarManifesto(m!);
        } catch (e) {
          falha = falha ?? e;
          estado.cancelar = true;   // um caiu (depois das novas tentativas): os outros param também
        }
      }
    };
    await Promise.all([trabalhador(), trabalhador(), trabalhador()]);
    if (estado.apagado) { _cache.delete(docId); return ''; }
    await gravarManifesto(m);
    if (falha) throw falha;

    const frase = estado.cancelar
      ? `Parado em ${feitos} de ${m.total}. Toque de novo para continuar.`
      : `Pronto: o livro inteiro está no iPhone (${m.total} trechos).`;
    avisar(feitos, m.total, frase);
    return frase;
  } catch (e: any) {
    // 🚨 Pasta apagada no meio: gravar o manifesto aqui o recriaria na memória
    //    (trechos que não existem mais) e o aviso diria «sem conexão».
    if (estado.apagado) { _cache.delete(docId); return ''; }
    const m = await lerManifesto(docId);
    if (m) await gravarManifesto(m).catch(() => {});
    const frase = e?.code === 'ECONNABORTED'
      ? 'O download parou: o servidor demorou demais para gerar a voz. O que já baixou fica guardado; toque de novo para continuar.'
      : e?.response || /HTTP/.test(String(e?.message))
        ? 'O download parou: o servidor não respondeu. O que já baixou fica guardado.'
        : 'O download parou: sem conexão. O que já baixou fica guardado.';
    const b = m ? Object.keys(m.trechos).length : 0;
    avisar(b, m?.total ?? 0, frase);
    return frase;
  } finally {
    _emCurso = null;
  }
}
