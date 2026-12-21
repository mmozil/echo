// Wrapper sobre react-native-track-player com setup idempotente
// e API simplificada pra o resto do app.
import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  IOSCategory,
  IOSCategoryMode,
  PitchAlgorithm,
} from 'react-native-track-player';

// =========================================================================
// O AVANÇO DE TRECHO MORA AQUI, FORA DA ÁRVORE DO REACT
//
// Ele vivia num useTrackPlayerEvents dentro de app/reader/[id].tsx. Quem
// tocava no botão de voltar (ou saía da tela de leitura por qualquer caminho)
// desmontava a tela, o React limpava a inscrição, e quando o trecho corrente
// acabava não havia mais ninguém para tocar o seguinte: a voz parava sozinha,
// com o aparelho no bolso.
//
// 🚨 O playback service (service.ts) roda headless e sobrevive ao desmonte —
// é ele quem chama avancarTrecho(). A tela só REGISTRA como avançar.
// =========================================================================

type Avanco = () => Promise<void>;
let _avancar: Avanco | null = null;

export function definirAvanco(fn: Avanco | null) {
  _avancar = fn;
}

export async function avancarTrecho() {
  // 🚨 O podcast da IA toca pelo MESMO player. Sem esta guarda, o fim do
  //    podcast disparava o avanço e o livro recomeçava sozinho no trecho
  //    seguinte ao último ouvido.
  if (_avulso || !_avancar) return;
  try {
    await _avancar();
  } catch (e) {
    console.warn('[echo] avanço de trecho falhou:', e);
  }
}

// =========================================================================
// ÁUDIO AVULSO (podcast da IA) — toca e não avança livro nenhum
// =========================================================================
let _avulso = false;

/** true quando o que está no player NÃO é um trecho do livro aberto. */
export function tocandoAvulso() { return _avulso; }

/** Sai do áudio avulso (o podcast): esvazia o player. O livro recarrega no próximo play. */
export async function pararAvulso() {
  if (!_avulso) return;
  try { await TrackPlayer.reset(); } catch {}
  _urlAvulso = '';   // fila vazia: a tela da IA não pode mais dizer «Continuar»
  _livro = null;
}

// =========================================================================
// QUAL TRECHO DE QUAL LIVRO ESTÁ NO PLAYER — fora da árvore do React
// =========================================================================
// 🚨 O leitor guardava isso numa ref, que MORRE no desmonte. Voltar à
//    biblioteca com o áudio tocando e reabrir o MESMO livro montava um leitor
//    que achava o player vazio: no fim do trecho o avanço via «nada carregado»
//    e a leitura parava sozinha. Agora o leitor novo ADOTA o trecho — mas só se
//    a faixa ativa for a mesma que ele carregou (o Stop da tela de bloqueio
//    esvazia a fila sem passar por aqui).
// `voz`: as marcas palavra → tempo são por voz; o leitor que adota o trecho
// precisa das marcas da voz com que ELE foi carregado, não da voz da conta.
type TrechoNoPlayer = { docId: string; idx: number; url: string; voz: string };
let _livro: TrechoNoPlayer | null = null;

// O leitor aberto OUVE as marcações: o avanço de um leitor já desmontado (a
// função registrada sobrevive de propósito) pode terminar de carregar o trecho
// seguinte DEPOIS que o leitor novo adotou o anterior — sem ouvir, a tela
// ficava um trecho atrás e o avanço repetia o trecho.
const _ouvintesLivro = new Set<(m: TrechoNoPlayer) => void>();

export function marcarLivroNoPlayer(m: TrechoNoPlayer | null) {
  _livro = m;
  if (m) _ouvintesLivro.forEach((f) => { try { f(m); } catch {} });
}

export function ouvirLivroNoPlayer(f: (m: TrechoNoPlayer) => void) {
  _ouvintesLivro.add(f);
  return () => { _ouvintesLivro.delete(f); };
}

// A velocidade vive no player, não na tela: o leitor reaberto nascia em 1× com
// o áudio a 1,5× — os tempos na tela saíam errados e o trecho seguinte
// carregava em 1×. `getRate` não serve: pausado, o AVPlayer diz 0.
let _taxa = 1;
export function taxaAtual() { return _taxa; }

/** O trecho do livro `docId` que ainda está no player (e a voz dele), ou null. */
export async function trechoAdotavel(docId: string): Promise<{ idx: number; voz: string } | null> {
  if (_avulso || !_livro || _livro.docId !== docId) return null;
  const m = _livro;
  try {
    return (await TrackPlayer.getActiveTrack())?.url === m.url ? { idx: m.idx, voz: m.voz } : null;
  } catch {
    return null;
  }
}

// Onde o livro estava quando o podcast entrou — para retomar no mesmo ponto.
let _posAntesDoAvulso = 0;
export function posicaoAntesDoAvulso() { return _posAntesDoAvulso; }
// Qual áudio avulso está no player: trocar de aba na tela da IA e voltar não
// pode recomeçar o podcast do zero.
let _urlAvulso = '';
export function avulsoAtual() { return _avulso ? _urlAvulso : ''; }
/** O podcast `url` ainda está NA FILA? O Stop da tela de bloqueio esvazia o
 *  player sem passar por aqui — sem esta conferência o «Continuar» não tocava nada. */
export async function avulsoNaFila(url: string) {
  if (!_avulso || _urlAvulso !== url) return false;
  try { return (await TrackPlayer.getActiveTrack())?.url === url; } catch { return false; }
}

export async function tocarAvulso(track: TrackMeta) {
  await ensurePlayerSetup();
  if (!_avulso) {
    try { _posAntesDoAvulso = (await TrackPlayer.getProgress()).position * 1000; } catch { _posAntesDoAvulso = 0; }
  }
  _avulso = true;
  _urlAvulso = track.url;
  await TrackPlayer.reset();
  await TrackPlayer.add({ ...track, pitchAlgorithm: PitchAlgorithm.Voice });
  await TrackPlayer.play();
}

// =========================================================================
// TIMER PARA DORMIR — vive aqui, fora da árvore do React, pelo mesmo motivo
// do avanço: a tela de leitura pode ser desmontada com o áudio tocando.
// =========================================================================
export type Timer = { modo: 'minutos'; minutos: number; ate: number } | { modo: 'capitulo' } | null;
let _timer: Timer = null;
let _relogio: ReturnType<typeof setTimeout> | null = null;
const _ouvintes = new Set<(t: Timer) => void>();

function avisarTimer() { _ouvintes.forEach(fn => { try { fn(_timer); } catch {} }); }

export function ouvirTimer(fn: (t: Timer) => void) {
  _ouvintes.add(fn);
  fn(_timer);
  return () => { _ouvintes.delete(fn); };
}

export function timerAtual(): Timer { return _timer; }

/** minutos > 0 = para depois disso · 'capitulo' = para no fim do capítulo · null = desliga. */
export function ligarTimer(opcao: number | 'capitulo' | null) {
  if (_relogio) { clearTimeout(_relogio); _relogio = null; }
  if (opcao === null) {
    _timer = null;
  } else if (opcao === 'capitulo') {
    _timer = { modo: 'capitulo' };
  } else {
    const ate = Date.now() + opcao * 60_000;
    _timer = { modo: 'minutos', minutos: opcao, ate };
    _relogio = setTimeout(async () => {
      _relogio = null;
      _timer = null;
      avisarTimer();
      try { await TrackPlayer.pause(); } catch {}
    }, opcao * 60_000);
  }
  avisarTimer();
}

/**
 * Reserva do timer em minutos: se o relógio do JS foi segurado pelo sistema
 * com o app em segundo plano, o fim do trecho é a próxima chance de parar.
 * Quem chama (o avanço do leitor) para ALI e deixa o próximo trecho pronto.
 */
export function timerVencido(): boolean {
  if (_timer?.modo !== 'minutos' || Date.now() < _timer.ate) return false;
  ligarTimer(null);
  return true;
}

/** Chamado pelo avanço do livro: se o timer é «fim do capítulo», para e desliga. */
export async function pararSeFimDoCapitulo(trocouDeCapitulo: boolean): Promise<boolean> {
  if (_timer?.modo !== 'capitulo' || !trocouDeCapitulo) return false;
  _timer = null;
  avisarTimer();
  try { await TrackPlayer.pause(); } catch {}
  return true;
}

let setupPromise: Promise<void> | null = null;

export async function ensurePlayerSetup() {
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    try {
      await TrackPlayer.setupPlayer({
        // Mantém áudio ativo em background com bom comportamento iOS
        iosCategory: IOSCategory.Playback,
        iosCategoryMode: IOSCategoryMode.SpokenAudio,
        autoHandleInterruptions: true,
      });
    } catch (e: any) {
      // Idempotente: se já foi inicializado em uma sessão anterior, ignora
      if (!String(e?.message || '').includes('already')) throw e;
    }
    await TrackPlayer.updateOptions({
      android: {
        appKilledPlaybackBehavior: AppKilledPlaybackBehavior.PausePlayback,
      },
      // Botões que aparecem na notificação Android e no controle remoto iOS
      capabilities: [
        Capability.Play,
        Capability.Pause,
        Capability.JumpForward,
        Capability.JumpBackward,
        Capability.SeekTo,
        Capability.Stop,
      ],
      compactCapabilities: [
        Capability.Play,
        Capability.Pause,
        Capability.JumpForward,
        Capability.JumpBackward,
      ],
      notificationCapabilities: [
        Capability.Play,
        Capability.Pause,
        Capability.JumpForward,
        Capability.JumpBackward,
      ],
      forwardJumpInterval: 10,
      backwardJumpInterval: 10,
    });
  })();
  // 🚨 Guardar a promessa REJEITADA travava o áudio pelo resto da sessão:
  // toda chamada seguinte recebia a mesma falha, sem nunca tentar de novo.
  setupPromise.catch(() => { setupPromise = null; });
  return setupPromise;
}

export type TrackMeta = {
  url: string;
  title: string;       // Capítulo / nome do trecho
  artist: string;      // Título do livro
  artwork?: string;    // URL do cover (lockscreen art)
  duration?: number;   // segundos
  headers?: Record<string, string>;  // Bearer — o MP3 exige sessão do dono
};

/** `tocar=false` carrega e para: o player fica pausado na faixa nova (a
 *  velocidade só vale quando ele toca — SwiftAudioEx aplica rate × playWhenReady). */
export async function loadAndPlay(track: TrackMeta, seekSec = 0, rate = 1, tocar = true) {
  await ensurePlayerSetup();
  _avulso = false;
  _livro = null;   // a faixa velha sai agora; quem carregou marca a nova depois
  await TrackPlayer.reset();
  await TrackPlayer.add({
    url: track.url,
    title: track.title,
    artist: track.artist,
    artwork: track.artwork,
    duration: track.duration,
    headers: track.headers,
    // 🚨 Voz = ajuste de tempo no domínio do tempo (`.timeDomain` no iOS),
    //    que vai de 1/32× a 32×. O modo «sem latência» do AVPlayer só aceita
    //    degraus até 2× — e a velocidade agora vai a 4×.
    pitchAlgorithm: PitchAlgorithm.Voice,
  });
  if (seekSec > 0) await TrackPlayer.seekTo(seekSec);
  _taxa = rate;
  await TrackPlayer.setRate(rate);
  if (tocar) await TrackPlayer.play();
}

/** Esvazia o player (nada da faixa antiga pode sobrar para o AirPods retomar). */
export async function limparPlayer() {
  _livro = null;
  try { await TrackPlayer.reset(); } catch {}
}

export async function play() { await TrackPlayer.play(); }
export async function pause() { await TrackPlayer.pause(); }
export async function seekTo(seconds: number) { await TrackPlayer.seekTo(seconds); }
export async function setRate(rate: number) { _taxa = rate; await TrackPlayer.setRate(rate); }

export async function jumpBy(deltaSec: number) {
  const p = await TrackPlayer.getProgress();
  const target = Math.max(0, Math.min(p.position + deltaSec, p.duration || Infinity));
  await TrackPlayer.seekTo(target);
}

export async function getProgressMs(): Promise<{ position: number; duration: number }> {
  const p = await TrackPlayer.getProgress();
  return { position: p.position * 1000, duration: p.duration * 1000 };
}

// Atualiza metadata da track sem recarregar (ex: muda capítulo no display)
export async function updateNowPlayingMeta(meta: { title?: string; artist?: string; artwork?: string }) {
  try {
    const idx = await TrackPlayer.getActiveTrackIndex();
    if (idx == null) return;
    await TrackPlayer.updateMetadataForTrack(idx, {
      title: meta.title,
      artist: meta.artist,
      artwork: meta.artwork,
    });
  } catch {}
}
