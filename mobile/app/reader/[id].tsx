import { useEffect, useRef, useState, useCallback, useMemo, memo } from 'react';
import {
  View, Text, Pressable, ActivityIndicator, FlatList, ScrollView,
  Dimensions, Alert, Platform, StyleSheet, type StyleProp, type TextStyle,
} from 'react-native';
import { Image } from 'expo-image';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import TrackPlayer, {
  State,
  usePlaybackState,
  useProgress,
} from 'react-native-track-player';
import Svg, { Path } from 'react-native-svg';
import { Player } from '@/components/PlayerBar';
import { Folha, LinhaFolha } from '@/components/Folha';
import { BotaoVidro, Botao, Segmentado, Secao, Celula, Simbolo } from '@/components/ios';
import {
  tipo, espaco, raio, fonts, useTema, useSistema, type Paleta, useVisual, estiloTitulo, type Visual,
} from '@/lib/theme';
import {
  ensurePlayerSetup, loadAndPlay, play as tpPlay, pause as tpPause,
  jumpBy, seekTo as tpSeek, setRate as tpSetRate, definirAvanco,
  tocandoAvulso, pararAvulso, posicaoAntesDoAvulso, limparPlayer,
  ligarTimer, ouvirTimer, timerAtual, pararSeFimDoCapitulo, timerVencido, type Timer,
  marcarLivroNoPlayer, trechoAdotavel, ouvirLivroNoPlayer, taxaAtual,
} from '@/lib/player';
import {
  getDocument, getChunkAudio, getPageWords, getToc, saveProgress,
  audioUrl, pageImageUrl, coverUrl, authHeaders, getVoices, saveVoice,
  listarMarcadores, criarMarcador, editarMarcador, apagarMarcador,
  renomearDocumento, fraseDoErro,
  type Chunk, type Voz, type Marcador, type TocItem,
  temCapaDeLivro,
} from '@/lib/api';
import { mapearSumario, capituloDoTrecho, faixaDoCapitulo } from '@/lib/capitulo';
import {
  trechoLocal, guardarDetalhe, lerManifesto, baixarLivro, ouvirDownload,
  baixandoAgora, cancelarDownload, apagarBaixado, estadoDoLivro, type EstadoBaixado,
} from '@/lib/offline';
import {
  buildSentenceD, findNearestWord, sentenceRange,
  findBoundaryByWordSequence, findBoundaryByWordSequenceScored,
  buildWordTimingMap, type Word, type WordTimingMap,
} from '@/lib/highlight';

const SCREEN_W = Dimensions.get('window').width;
const PAGE_RATIO = 0.71;
const PAGE_HEIGHT = SCREEN_W / PAGE_RATIO;
// altura aproximada do player (3 + 11+46+11 + 8+28+11 = ~118)
const PLAYER_H = 118;

type Boundary = { offset_ms: number; duration_ms: number; text: string };
type ViewMode = 'pdf' | 'text';

const norm = (s: string) =>
  (s || '').toLowerCase().replace(/[.,;:!?"'()\[\]\-—–“”‘’]/g, '').replace(/\s+/g, ' ').trim();
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

// 🚨 O iOS não apresenta um alerta (nem o seletor de arquivo) enquanto um
//    Modal está saindo de cena: a chamada some sem erro. Toda ação que nasce
//    numa folha espera a folha fechar antes de abrir o próximo diálogo.
const depoisDeFechar = (fn: () => void) => setTimeout(fn, 380);

// Erro sem resposta do servidor = sem rede (axios não preenche `response`).
const semResposta = (e: any) => !e?.response;

export default function Reader() {
  const c = useTema();
  const v = useVisual();
  const styles = useMemo(() => criarEstilos(c, v), [c, v]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const docId = String(id);
  const insets = useSafeAreaInsets();
  const bottomPad = PLAYER_H + insets.bottom + 16;
  const sis = useSistema();
  const escuro = v.escuro;
  // A barra de cima FLUTUA sobre as paginas (desfoque do iOS): a lista
  // precisa saber a altura dela para a primeira pagina nao nascer escondida.
  const [altCabecalho, setAltCabecalho] = useState(insets.top + 104);

  const qc = useQueryClient();
  // Sem rede, o livro BAIXADO abre do manifesto guardado no aparelho.
  const [semRede, setSemRede] = useState(false);

  const { data, isLoading, error: erroDoLivro } = useQuery({
    queryKey: ['document', docId],
    queryFn: async () => {
      try {
        const d = await getDocument(docId);
        setSemRede(false);
        return d;
      } catch (e: any) {
        if (!semResposta(e)) throw e;
        const m = await lerManifesto(docId);
        if (m?.detalhe) { setSemRede(true); return m.detalhe; }
        throw e;
      }
    },
    // Páginas novas entrando no fim: o livro segue aberto e cresce sozinho.
    refetchInterval: (q) => (q.state.data?.document?.status === 'acrescentando' ? 3000 : false),
  });

  // Sumário: nome do capítulo no player, timer «fim do capítulo» e escopo da IA
  const { data: toc } = useQuery({
    queryKey: ['toc', docId],
    queryFn: async () => {
      try {
        return await getToc(docId);
      } catch (e: any) {
        if (!semResposta(e)) throw e;
        const m = await lerManifesto(docId);
        if (m?.sumario) return m.sumario;
        throw e;
      }
    },
  });

  const { data: marcadores } = useQuery({
    queryKey: ['marcadores', docId],
    queryFn: () => listarMarcadores(docId),
    enabled: !semRede,
  });

  // 🚨 O capítulo sai do TRECHO, não da página: dois capítulos curtos cabem
  //    na mesma página de um livro que o Echo diagramou (src/lib/capitulo.ts).
  const mapa = useMemo(() => mapearSumario(toc, data?.chunks), [toc, data?.chunks]);
  const capituloDe = useCallback(
    (idx: number) => capituloDoTrecho(toc, data?.chunks, mapa, idx),
    [toc, data?.chunks, mapa],
  );

  const [viewMode, setViewMode] = useState<ViewMode>('pdf');
  const [tocOpen, setTocOpen] = useState(false);
  const [chunkIdx, setChunkIdx] = useState(0);
  const [boundaries, setBoundaries] = useState<Boundary[]>([]);
  const [pageWords, setPageWords] = useState<Record<number, Word[]>>({});
  const [pageTimings, setPageTimings] = useState<Record<number, WordTimingMap>>({});
  const [activeBIdx, setActiveBIdx] = useState(-1);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [speed, setSpeed] = useState(1);
  // Voz: o ref é quem manda na hora de pedir o áudio. O estado só pinta o
  // rótulo — ler do estado dentro do playChunk pegaria o valor de antes da
  // troca (closure), e a pessoa ouviria a voz velha achando que não mudou.
  const [voice, setVoiceLabel] = useState('pt-BR-AntonioNeural');
  const [voices, setVoices] = useState<Voz[]>([]);
  const voiceRef = useRef('pt-BR-AntonioNeural');
  // Resolve quando a voz da CONTA chega (ou falha). O primeiro play espera por
  // ela até 1,5 s: sem isso, numa rede lenta o livro começava na voz padrão.
  const vozPronta = useRef<Promise<void> | null>(null);
  // Estado do TrackPlayer (lockscreen-aware)
  const playbackState = usePlaybackState();
  const progress = useProgress(250); // 250ms tick — suave pra highlight
  const isPlaying = playbackState.state === State.Playing;
  const posMs = progress.position * 1000;

  const soundChunkIdxRef = useRef(-1); // qual chunk está atualmente carregado
  // «Nada deste livro no player»: zera a ref E a marca fora da árvore — senão
  // um leitor reaberto adotaria um trecho que este aqui já largou.
  const esquecerTrecho = () => { soundChunkIdxRef.current = -1; marcarLivroNoPlayer(null); };
  // Carga em voo e a última concluída: trocar a voz DURANTE uma carga tem de
  // herdar o alvo dela (trecho, ponto e se toca) — `posMs` vale 0 enquanto o
  // AVPlayer carrega, e `isLoadingAudio` não diz se a carga era para tocar.
  const cargaEmVooRef = useRef<{ idx: number; ms: number; tocar: boolean } | null>(null);
  const ultimaCargaRef = useRef<{ idx: number; ms: number; tocar: boolean } | null>(null);
  const flatRef = useRef<FlatList<number>>(null);
  const chunkDur = useRef<Record<number, number>>({});
  const userScrollingRef = useRef(false);
  const userScrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playSeqRef = useRef(0);
  // Ponto de retomada dentro do trecho para o próximo play: a posição salva
  // ao abrir o livro, ou onde o livro estava quando o podcast da IA entrou.
  const retomarMsRef = useRef<number | null>(null);

  const [maisAberto, setMaisAberto] = useState(false);
  const [marcAberto, setMarcAberto] = useState(false);
  const [timer, setTimer] = useState<Timer>(timerAtual());
  const [baixado, setBaixado] = useState<EstadoBaixado>(null);
  const [baixando, setBaixando] = useState<{ feitos: number; total: number } | null>(null);

  useEffect(() => ouvirTimer(setTimer), []);

  // Download para ouvir sem internet — o andamento chega por aqui mesmo se a
  // tela tiver sido fechada e reaberta no meio.
  useEffect(() => {
    estadoDoLivro(docId).then(setBaixado).catch(() => {});
    if (baixandoAgora() === docId) setBaixando({ feitos: 0, total: 0 });
    return ouvirDownload((id, feitos, total, fim) => {
      if (id !== docId) return;
      if (fim) {
        setBaixando(null);
        estadoDoLivro(docId).then(setBaixado).catch(() => {});
      } else {
        setBaixando({ feitos, total });
      }
    });
  }, [docId]);

  // Com rede, o detalhe e o sumário vão para o manifesto do livro baixado:
  // é o que abre o livro quando a rede cair.
  useEffect(() => {
    if (data && !semRede) guardarDetalhe(docId, data, toc).catch(() => {});
  }, [data, toc, semRede, docId]);

  // Voltando do podcast da IA: o player está com outro áudio (ou vazio), e o
  // livro recarrega no próximo play, no ponto em que estava.
  useFocusEffect(useCallback(() => {
    if (tocandoAvulso()) {
      pararAvulso().catch(() => {});
      if (soundChunkIdxRef.current >= 0) retomarMsRef.current = posicaoAntesDoAvulso();
      esquecerTrecho();
    }
  }, []));

  // Inicializa o TrackPlayer uma vez (lockscreen + bg audio)
  useEffect(() => {
    ensurePlayerSetup().catch((e) => console.warn('player setup:', e));
  }, []);

  // Atualiza chunkDur com a duração real quando o áudio carrega
  useEffect(() => {
    if (progress.duration > 0 && soundChunkIdxRef.current >= 0 && !tocandoAvulso()) {
      chunkDur.current[soundChunkIdxRef.current] = progress.duration * 1000;
    }
  }, [progress.duration]);

  useEffect(() => {
    if (data?.progress?.current_chunk != null) {
      setChunkIdx(data.progress.current_chunk);
      // A posição DENTRO do trecho já era salva a cada 10 s, mas o play
      // começava do zero do trecho: quem fechou no meio reouvia o começo.
      retomarMsRef.current = data.progress.position_ms || 0;
    }
  }, [data?.document?.id]);

  // 🚨 Reabrir o MESMO livro com o áudio tocando (voltou à biblioteca e
  //    entrou de novo): o leitor novo nascia achando o player vazio, e no fim
  //    do trecho o avanço via «nada carregado» e a leitura parava. Adota o
  //    trecho que está no player — só se a faixa ativa for a mesma que foi
  //    marcada — e busca as marcas da voz com que ele foi carregado.
  useEffect(() => {
    if (!data) return;
    let vivo = true;
    const adotar = async (a: { idx: number; voz: string }) => {
      soundChunkIdxRef.current = a.idx;
      retomarMsRef.current = null;
      setChunkIdx(a.idx);
      setSpeed(taxaAtual());
      try {
        const local = await trechoLocal(docId, a.idx, a.voz);
        const marcas = local ? local.marcas : (await getChunkAudio(docId, a.idx, a.voz)).boundaries;
        if (vivo && soundChunkIdxRef.current === a.idx) setBoundaries(marcas);
      } catch {}
    };
    trechoAdotavel(docId).then((a) => {
      if (!vivo || !a || soundChunkIdxRef.current >= 0 || cargaEmVooRef.current) return;
      adotar(a);
    }).catch(() => {});
    // Outro carregamento deste livro (o avanço de um leitor já desmontado)
    // marcou um trecho que não é o desta tela: segue o player. A carga desta
    // própria tela marca DEPOIS de pôr a ref no trecho, então não cai aqui.
    const parar = ouvirLivroNoPlayer((m) => {
      if (!vivo || m.docId !== docId || m.idx === soundChunkIdxRef.current || cargaEmVooRef.current) return;
      adotar(m);
    });
    return () => { vivo = false; parar(); };
  }, [data?.document?.id, docId]);

  // Pré-carrega palavras + mapa de timing das próximas páginas
  // O mapa palavra→offset_ms é o que dá precisão Speechify-level no click
  useEffect(() => {
    if (!data) return;
    const chunk = data.chunks[chunkIdx];
    if (!chunk) return;
    const pages = [chunk.page, chunk.page + 1, chunk.page + 2]
      .filter(p => p >= 1 && p <= data.document.total_pages);

    pages.forEach(async (p) => {
      try {
        // 1) Palavras da página com posições
        let words = pageWords[p];
        if (!words) {
          words = await getPageWords(docId, p);
          setPageWords(prev => ({ ...prev, [p]: words }));
        }
        // 2) Mapa de timing (se ainda não tem) — na voz que VAI tocar
        if (pageTimings[p]) return;
        const pageChunks = data.chunks.filter(c => c.page === p);
        if (!pageChunks.length) return;
        const voz = voiceRef.current;
        const marcas = await Promise.all(pageChunks.map(async c => {
          const local = await trechoLocal(docId, c.index, voz).catch(() => null);
          if (local) return local.marcas;
          return (await getChunkAudio(docId, c.index, voz).catch(() => null))?.boundaries ?? null;
        }));
        const valid = pageChunks
          .map((c, i) => marcas[i] ? { index: c.index, boundaries: marcas[i]! } : null)
          .filter((x): x is { index: number; boundaries: Boundary[] } => !!x);
        if (!valid.length || voz !== voiceRef.current) return;   // trocaram a voz no meio
        const map = buildWordTimingMap(words, valid);
        setPageTimings(prev => ({ ...prev, [p]: map }));
      } catch (e) {
        console.warn('preload page', p, e);
      }
    });
  }, [chunkIdx, data?.document?.id]);

  // Auto-scroll pra página atual durante playback (PDF view)
  useEffect(() => {
    if (viewMode !== 'pdf' || !data || userScrollingRef.current) return;
    const chunk = data.chunks[chunkIdx];
    if (!chunk) return;
    flatRef.current?.scrollToIndex({ index: chunk.page - 1, animated: true, viewPosition: 0.1 });
  }, [chunkIdx, data?.document?.id, viewMode]);

  // Voz salva na conta — mesma da web
  // 🚨 Sem rede o getVoices não volta, e a voz ficaria na padrão: um livro
  //    baixado em outra voz não acharia os próprios arquivos e pediria a rede.
  //    Até a conta responder, vale a voz em que o livro foi BAIXADO.
  useEffect(() => {
    let daConta = false;
    lerManifesto(docId).then((m) => {
      if (m && !daConta) { voiceRef.current = m.voz; setVoiceLabel(m.voz); }
    }).catch(() => {});
    vozPronta.current = getVoices()
      .then(({ voices: vs, selected }) => {
        daConta = true;
        setVoices(vs);
        if (selected) { voiceRef.current = selected; setVoiceLabel(selected); }
      })
      .catch(() => {});
  }, [docId]);

  // Toca chunk com proteção anti-overlap (TrackPlayer)
  // `tocar=false`: carrega o trecho e deixa PAUSADO (trocar a voz com a leitura
  // parada). Falhando, esvazia o player e não avisa — ninguém pediu para tocar.
  const playChunk = useCallback(async (idx: number, seekToMs = 0, tocar = true) => {
    if (!data) return;

    // FAST PATH: mesmo chunk já carregado → só seek (sem reload)
    if (soundChunkIdxRef.current === idx) {
      try {
        await tpSeek(seekToMs / 1000);
        if (tocar) await tpPlay();
        saveProgress(docId, idx, seekToMs).catch(() => {});
        return;
      } catch (e) {
        console.warn('[playChunk] fast-path falhou, full reload:', e);
      }
    }

    const seq = ++playSeqRef.current;
    setIsLoadingAudio(true);
    cargaEmVooRef.current = { idx, ms: seekToMs, tocar };
    try {
      if (vozPronta.current) {
        await Promise.race([vozPronta.current, new Promise((ok) => setTimeout(ok, 1500))]);
      }
      // Baixado nesta voz? Toca do aparelho — com ou sem rede.
      const voz = voiceRef.current;
      const local = await trechoLocal(docId, idx, voz);
      const audio = local ? null : await getChunkAudio(docId, idx, voz);
      if (seq !== playSeqRef.current) return;
      setBoundaries(local ? local.marcas : audio!.boundaries);

      const chunk = data.chunks[idx];
      const cap = capituloDe(idx);
      const chapterName = cap >= 0 && toc ? toc[cap].title
        : chunk ? `Página ${chunk.page}` : `Trecho ${idx + 1}`;

      const url = local ? local.uri : audioUrl(audio!.audio_url);
      await loadAndPlay(
        {
          url,
          title: chapterName,
          artist: data.document.title,
          artwork: coverUrl(data.document.id).uri,
          headers: local ? undefined : authHeaders(),
        },
        seekToMs / 1000,
        speed,
        tocar,
      );

      if (seq !== playSeqRef.current) return;
      soundChunkIdxRef.current = idx;
      marcarLivroNoPlayer({ docId, idx, url, voz });
      ultimaCargaRef.current = { idx, ms: seekToMs, tocar };
      setChunkIdx(idx);
      saveProgress(docId, idx, seekToMs).catch(() => {});
    } catch (e: any) {
      if (!tocar) {
        if (seq === playSeqRef.current) { retomarMsRef.current = seekToMs; await limparPlayer(); }
        return;
      }
      Alert.alert('Não consegui tocar', semResposta(e)
        ? 'Sem conexão, e este trecho não está baixado no iPhone.'
        : fraseDoErro(e, 'O áudio deste trecho não carregou. Tente de novo.'));
    } finally {
      if (seq === playSeqRef.current) { setIsLoadingAudio(false); cargaEmVooRef.current = null; }
    }
  }, [data, docId, speed, toc, capituloDe]);

  // Auto-advance: a tela REGISTRA como avançar; quem CHAMA é o playback
  // service (mobile/service.ts), que roda headless.
  //
  // 🚨 Isto era um useTrackPlayerEvents aqui dentro. Sair da tela de leitura
  // (o chevron de voltar, ou qualquer navegação) desmontava o componente, o
  // React limpava a inscrição, e no fim do trecho não havia ninguém para
  // tocar o seguinte — a leitura morria sozinha. Registrando fora da árvore,
  // a função sobrevive ao desmonte e o livro continua.
  //
  // 🚨 De propósito SEM cleanup no desmonte: limpar aqui devolveria o defeito.
  // Abrir outro documento substitui o registro, que é o que se quer.
  useEffect(() => {
    if (!data) return;
    definirAvanco(async () => {
      // Recém-reaberto, a adoção (assíncrona) pode ainda não ter chegado.
      if (soundChunkIdxRef.current < 0 && !cargaEmVooRef.current) {
        const a = await trechoAdotavel(docId);
        if (a && soundChunkIdxRef.current < 0) soundChunkIdxRef.current = a.idx;
      }
      const nextIdx = soundChunkIdxRef.current + 1;
      if (nextIdx <= 0) return;
      if (nextIdx >= data.chunks.length) {
        await pararSeFimDoCapitulo(true);   // fim do livro: o timer de capítulo desliga
        return;
      }
      // Timer «fim do capítulo»: o capítulo acabou → para AQUI, e o próximo
      // play começa no capítulo seguinte (não repete o fim do anterior).
      if (timerVencido() || await pararSeFimDoCapitulo(capituloDe(nextIdx - 1) !== capituloDe(nextIdx))) {
        esquecerTrecho();
        retomarMsRef.current = 0;
        setChunkIdx(nextIdx);
        saveProgress(docId, nextIdx, 0).catch(() => {});
        return;
      }
      await playChunk(nextIdx, 0);
    });
  }, [data, playChunk, capituloDe, docId]);

  // O progresso guardava a posição de PARTIDA do trecho, nunca a corrente:
  // quem ouvia 50s e fechava o app voltava ao início daquele trecho e reouvia
  // tudo. Agora a posição real vai ao servidor a cada 10s de reprodução.
  useEffect(() => {
    if (!isPlaying) return;
    const t = setInterval(async () => {
      const idx = soundChunkIdxRef.current;
      // Durante o podcast da IA o player toca OUTRO áudio: salvar agora
      // gravaria a posição do podcast como se fosse a do livro.
      if (idx < 0 || tocandoAvulso()) return;
      try {
        const p = await TrackPlayer.getProgress();
        await saveProgress(docId, idx, Math.round(p.position * 1000));
      } catch {}
    }, 10000);
    return () => clearInterval(t);
  }, [isPlaying, docId]);

  const togglePlay = useCallback(async () => {
    if (soundChunkIdxRef.current < 0 || tocandoAvulso()) {
      esquecerTrecho();
      const ms = retomarMsRef.current ?? 0;
      retomarMsRef.current = null;
      await playChunk(chunkIdx, ms);
      return;
    }
    if (isPlaying) await tpPause();
    else await tpPlay();
  }, [chunkIdx, playChunk, isPlaying]);

  // Navega pra primeira chunk de uma dada página (TOC click)
  const goToPage = useCallback(async (page: number) => {
    if (!data) return;
    const chunk = data.chunks.find(c => c.page >= page);
    if (!chunk) return;
    setTocOpen(false);
    await playChunk(chunk.index, 0);
  }, [data, playChunk]);

  const skip10 = useCallback((dir: 1 | -1) => {
    jumpBy(dir * 10).catch(() => {});
  }, []);

  useEffect(() => {
    if (!boundaries.length) { setActiveBIdx(-1); return; }
    let idx = -1;
    for (let i = 0; i < boundaries.length; i++) {
      const b = boundaries[i];
      if (posMs >= b.offset_ms && posMs < b.offset_ms + b.duration_ms + 300) { idx = i; break; }
    }
    setActiveBIdx(idx);
  }, [posMs, boundaries]);

  // Click em qualquer palavra → lookup no mapa pré-construído (precisão Speechify)
  const handlePagePress = useCallback(async (page: number, relX: number, relY: number) => {
    if (!data || isLoadingAudio) return;
    setIsLoadingAudio(true);
    const meu = playSeqRef.current;
    try {
      // Garantir words + timing map
      let words = pageWords[page];
      if (!words) {
        words = await getPageWords(docId, page);
        setPageWords(prev => ({ ...prev, [page]: words }));
      }
      if (!words.length) return;

      let timingMap = pageTimings[page];
      if (!timingMap) {
        const pageChunks = data.chunks.filter(c => c.page === page);
        // Marcas da voz que VAI tocar: do aparelho se baixado, senão do servidor.
        const voz = voiceRef.current;
        const marcas = await Promise.all(pageChunks.map(async c => {
          const local = await trechoLocal(docId, c.index, voz).catch(() => null);
          if (local) return local.marcas;
          return (await getChunkAudio(docId, c.index, voz).catch(() => null))?.boundaries ?? null;
        }));
        const valid = pageChunks
          .map((c, i) => marcas[i] ? { index: c.index, boundaries: marcas[i]! } : null)
          .filter((x): x is { index: number; boundaries: Boundary[] } => !!x);
        timingMap = buildWordTimingMap(words, valid);
        // Mapa vazio (sem rede, nada baixado) não se guarda: a página voltaria
        // a só «tocar do começo» pelo resto da sessão.
        if (valid.length && voz === voiceRef.current) setPageTimings(prev => ({ ...prev, [page]: timingMap! }));
      }

      const wordIdx = findNearestWord(words, clamp(relX, 0, 1), clamp(relY, 0, 1));

      // Lookup direto no mapa: palavra clicada → exact offset_ms
      let target = timingMap[wordIdx];
      // Fallback se buraco no mapa: vizinhos
      for (let d = 1; !target && d < 5; d++) {
        target = timingMap[wordIdx + d] ?? timingMap[wordIdx - d];
      }
      if (!target) {
        // último fallback: primeiro chunk da página
        const sameP = data.chunks.find(c => c.page === page);
        if (sameP) await playChunk(sameP.index, 0);
        return;
      }

      console.log('[click] palavra', wordIdx, '→ chunk', target.chunkIdx, '@', target.offsetMs, 'ms');

      // As marcas do trecho vêm do próprio playChunk (carga cheia) ou já estão
      // na tela (mesmo trecho) — buscar de novo aqui só exigia rede à toa.
      await playChunk(target.chunkIdx, target.offsetMs);
    } catch (e: any) {
      console.warn('handlePagePress:', e);
      // Sem rede as palavras da página não chegam: toca a página do começo
      // (do aparelho, se o livro estiver baixado) em vez de não fazer nada.
      const daPagina = semResposta(e) ? data.chunks.find(c => c.page === page) : undefined;
      if (daPagina) { setIsLoadingAudio(false); await playChunk(daPagina.index, 0); }
    } finally {
      // 🚨 Sem isto, tocar outra palavra do MESMO trecho (caminho rápido do
      //    playChunk, que não mexe no carregando) deixava a página surda.
      //    Só se ninguém começou a carregar depois — aí quem apaga é ele.
      if (playSeqRef.current === meu) setIsLoadingAudio(false);
    }
  }, [data, docId, pageWords, pageTimings, playChunk, isLoadingAudio]);

  // ── Menu «Mais» ──────────────────────────────────────────────────────────
  function fecharEDepois(fn: () => void) {
    setMaisAberto(false);
    setMarcAberto(false);
    depoisDeFechar(fn);
  }

  const atualizarMarcadores = () => qc.invalidateQueries({ queryKey: ['marcadores', docId] });

  function marcarAqui() {
    fecharEDepois(() => {
      const salvar = async (nota: string) => {
        try { await criarMarcador(docId, chunkIdx, nota.trim()); atualizarMarcadores(); }
        catch (e) { Alert.alert('Não marquei', fraseDoErro(e)); }
      };
      if (Platform.OS === 'ios') {
        Alert.prompt('Marcar este trecho', 'Escreva uma nota, se quiser.', [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Marcar', onPress: (nota?: string) => salvar(nota || '') },
        ], 'plain-text');
      } else {
        salvar('');
      }
    });
  }

  function opcoesDoMarcador(m: Marcador) {
    fecharEDepois(() => {
      Alert.alert(`Página ${m.pagina}`, m.nota || m.trecho, [
        { text: 'Ouvir daqui', onPress: () => { esquecerTrecho(); playChunk(m.chunk_index, 0); } },
        ...(Platform.OS === 'ios' ? [{
          text: m.nota ? 'Editar a nota' : 'Escrever uma nota',
          onPress: () => depoisDeFechar(() => Alert.prompt('Nota', undefined, [
            { text: 'Cancelar', style: 'cancel' },
            { text: 'Salvar', onPress: async (nota?: string) => {
              try { await editarMarcador(m.id, (nota || '').trim()); atualizarMarcadores(); }
              catch (e) { Alert.alert('Não salvei', fraseDoErro(e)); }
            } },
          ], 'plain-text', m.nota)),
        }] : []),
        { text: 'Apagar', style: 'destructive' as const, onPress: async () => {
          try { await apagarMarcador(m.id); atualizarMarcadores(); }
          catch (e) { Alert.alert('Não apaguei', fraseDoErro(e)); }
        } },
        { text: 'Cancelar', style: 'cancel' as const },
      ]);
    });
  }

  function abrirIa() {
    if (!data) return;
    setMaisAberto(false);
    const cap = capituloDe(chunkIdx);
    const faixa = toc && cap >= 0 ? faixaDoCapitulo(toc, cap, data.document.total_pages) : null;
    router.push({
      pathname: '/ia/[id]',
      params: {
        id: docId,
        titulo: data.document.title,
        capitulo: faixa && toc ? toc[cap].title : '',
        ini: faixa ? String(faixa[0]) : '',
        fim: faixa ? String(faixa[1]) : '',
      },
    } as any);
  }

  function acrescentar() {
    if (!data) return;
    setMaisAberto(false);
    router.push({ pathname: '/fotos', params: { docId, livro: data.document.title } } as any);
  }

  function baixar() {
    if (!data) return;
    const emCurso = baixandoAgora();
    if (emCurso === docId) {
      setMaisAberto(false);
      cancelarDownload();
      return;
    }
    if (emCurso) {
      fecharEDepois(() => Alert.alert('Ouvir sem internet',
        'Outro livro está baixando agora. Espere ele terminar, ou pare o download dele no menu daquele livro.'));
      return;
    }
    const faltam = data.chunks.length - (baixado && baixado.voz === voiceRef.current ? baixado.baixados : 0);
    // ~0,5 MB por trecho: MP3 de 48 kbit/s e ~80 s de fala em 1.200 caracteres (estimativa).
    const mb = Math.max(1, Math.round(faltam * 0.5));
    fecharEDepois(() => Alert.alert(
      'Ouvir sem internet',
      `Baixar o áudio de ${faltam} ${faltam === 1 ? 'trecho' : 'trechos'} na voz atual — cerca de ${mb} MB. `
        + 'Prefira o Wi‑Fi. Você pode parar quando quiser; o que baixou fica guardado.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Baixar', onPress: async () => {
          setBaixando({ feitos: data.chunks.length - faltam, total: data.chunks.length });
          const frase = await baixarLivro(data, voiceRef.current, toc);
          setBaixando(null);
          estadoDoLivro(docId).then(setBaixado).catch(() => {});
          if (frase) Alert.alert('Ouvir sem internet', frase);   // '' = apagaram no meio
        } },
      ],
    ));
  }

  function apagarDownload() {
    fecharEDepois(() => Alert.alert('Apagar o download?', 'O livro continua na sua conta; só o áudio sai do iPhone.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Apagar', style: 'destructive', onPress: async () => {
        if (baixandoAgora() === docId) cancelarDownload(true);
        await apagarBaixado(docId).catch(() => {});
        setBaixado(null);
      } },
    ]));
  }

  function renomear() {
    if (!data) return;
    fecharEDepois(() => Alert.prompt('Renomear', undefined, async (novo?: string) => {
      const t = (novo || '').trim();
      if (!t || t === data.document.title) return;
      try {
        await renomearDocumento(docId, t);
        qc.invalidateQueries({ queryKey: ['document', docId] });
        qc.invalidateQueries({ queryKey: ['documents'] });
      } catch (e) { Alert.alert('Não renomeei', fraseDoErro(e)); }
    }, 'plain-text', data.document.title));
  }

  if (isLoading || !data) {
    return (
      <View style={[styles.fill, styles.center]}>
        {erroDoLivro ? (
          <>
            <Simbolo nome={semResposta(erroDoLivro) ? 'wifi.slash' : 'exclamationmark.triangle.fill'}
              tamanho={44} cor={c.rotulo3} />
            <Text style={styles.erroTitulo}>Não consegui abrir este livro</Text>
            <Text style={styles.erroTexto}>
              {semResposta(erroDoLivro) ? 'Sem conexão, e ele não está baixado no iPhone.' : fraseDoErro(erroDoLivro)}
            </Text>
            <Botao titulo="Voltar" rotulo="Voltar para a biblioteca" variante="cinza" tamanho="medio"
              icone="chevron.left" onPress={() => router.back()} estilo={styles.erroBotao} />
          </>
        ) : <ActivityIndicator color={c.rotulo3} />}
      </View>
    );
  }

  const doc = data.document;
  const chunk = data.chunks[chunkIdx];

  // Nome do capítulo pelo trecho (src/lib/capitulo.ts)
  const currentPage = chunk?.page || 1;
  const capAtual = capituloDe(chunkIdx);
  const chapterName = capAtual >= 0 && toc ? toc[capAtual].title : null;
  const acrescentando = doc.status === 'acrescentando';
  const rotuloDownload = baixando
    ? `Baixando${baixando.total ? ` ${baixando.feitos} de ${baixando.total}` : ''} — toque para parar`
    : baixado && baixado.baixados >= baixado.total && baixado.total > 0
      ? 'Baixado no iPhone'
      : baixado && baixado.baixados > 0
        ? `Continuar o download (${baixado.baixados} de ${baixado.total})`
        : 'Baixar para ouvir sem internet';
  const avisoDownload = baixado && !baixando && baixado.voz !== voice
    ? 'Baixado em outra voz — baixar de novo usa a atual'
    : baixado && baixado.baixados >= baixado.total && baixado.total > 0 && !baixando
      ? 'Toca mesmo sem rede' : undefined;

  // Tempo: prefere duração real do áudio carregado, depois server (DB), depois estimativa
  const AVG = 50000;
  const durOf = (i: number) => chunkDur.current[i] || data.chunks[i]?.duration_ms || AVG;
  let elapsed = 0;
  for (let i = 0; i < chunkIdx; i++) elapsed += durOf(i);
  elapsed += posMs;
  let total = 0;
  for (let i = 0; i < data.chunks.length; i++) total += durOf(i);
  const pct = total > 0 ? (elapsed / total) * 100 : 0;

  // Arrastar a barra percorre o LIVRO, nao o trecho: `elapsed`/`total` ja' sao
  // do livro inteiro, entao a fracao vira (trecho, deslocamento dentro dele).
  const seekFraction = (f: number) => {
    if (!data?.chunks?.length || total <= 0) return;
    const alvo = total * Math.min(1, Math.max(0, f));
    let acc = 0;
    for (let i = 0; i < data.chunks.length; i++) {
      const d = durOf(i);
      if (acc + d > alvo || i === data.chunks.length - 1) {
        playChunk(i, Math.max(0, alvo - acc));
        return;
      }
      acc += d;
    }
  };

  const veuBarra = Platform.OS === 'ios' ? 'transparent' : (escuro ? 'rgba(0,0,0,0.86)' : 'rgba(242,242,247,0.9)');

  return (
    <View style={styles.fill}>
      {viewMode === 'pdf' ? (
        <FlatList
          ref={flatRef}
          data={Array.from({ length: doc.total_pages }, (_, i) => i + 1)}
          keyExtractor={(p) => String(p)}
          showsVerticalScrollIndicator={false}
          style={styles.paginas}
          contentContainerStyle={{ paddingTop: altCabecalho + espaco.pequeno, paddingBottom: bottomPad }}
          getItemLayout={(_, i) => ({ length: PAGE_HEIGHT + 8, offset: (PAGE_HEIGHT + 8) * i, index: i })}
          onScrollBeginDrag={() => {
            userScrollingRef.current = true;
            if (userScrollTimer.current) clearTimeout(userScrollTimer.current);
          }}
          onMomentumScrollEnd={() => {
            if (userScrollTimer.current) clearTimeout(userScrollTimer.current);
            userScrollTimer.current = setTimeout(() => { userScrollingRef.current = false; }, 5000);
          }}
          renderItem={({ item: page }) => (
            <PdfPage
              docId={docId}
              page={page}
              words={pageWords[page]}
              isActive={chunk?.page === page}
              boundaries={boundaries}
              activeBIdx={activeBIdx}
              onPress={(relX, relY) => handlePagePress(page, relX, relY)}
            />
          )}
        />
      ) : (
        <TextView
          chunks={data.chunks}
          chunkIdx={chunkIdx}
          boundaries={boundaries}
          activeBIdx={activeBIdx}
          onPlayChunk={(i) => playChunk(i, 0)}
          bottomPadding={bottomPad}
          topPadding={altCabecalho}
          toc={toc}
          capituloDe={capituloDe}
        />
      )}

      {/* Barra de cima no desenho do iOS 26: botoes de vidro, titulo no meio e
          desfoque por baixo — as paginas correm por tras dela.
          🚨 Antes: voltar era o TEXTO «‹» num alvo de ~38pt e «Capitulos» nao
             existia como botao. «Ensure that each button clearly communicates
             its purpose.» */}
      <View
        style={[styles.cabecalho, { paddingTop: insets.top }]}
        onLayout={(e) => setAltCabecalho(e.nativeEvent.layout.height)}
      >
        <BlurView
          intensity={80}
          tint={Platform.OS === 'ios'
            ? (escuro ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight')
            : (escuro ? 'dark' : 'light')}
          style={StyleSheet.absoluteFill}
        />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: veuBarra }]} pointerEvents="none" />

        <View style={styles.navBar}>
          <View style={styles.navLado}>
            <BotaoVidro simbolo="chevron.left" rotulo="Voltar para a biblioteca" onPress={() => router.back()} />
          </View>

          <View style={styles.navCentro}>
            <Text numberOfLines={1} style={styles.navTitulo} accessibilityRole="header">{doc.title}</Text>
            <Text numberOfLines={1} style={styles.navSub}>
              {chapterName ? `${chapterName} · ` : ''}pág {currentPage} de {doc.total_pages}
            </Text>
          </View>

          <View style={[styles.navLado, styles.navLadoDireito]}>
            <BotaoVidro
              simbolo="list.bullet"
              rotulo="Capítulos"
              dica={toc?.length ? `${toc.length} capítulos` : 'Este livro não tem índice'}
              onPress={() => setTocOpen(true)}
              desabilitado={!toc?.length}
            />
            <BotaoVidro
              simbolo="ellipsis"
              rotulo="Mais opções"
              dica="Marcadores, inteligência artificial, acrescentar páginas, baixar, renomear"
              onPress={() => setMaisAberto(true)}
            />
          </View>
        </View>

        {semRede || acrescentando ? (
          <View style={styles.faixa} accessibilityLiveRegion="polite">
            {acrescentando && !semRede
              ? <ActivityIndicator size="small" color={c.rotulo2} />
              : <Simbolo nome="wifi.slash" tamanho={15} cor={c.rotulo2} peso="semibold" />}
            <Text style={styles.faixaTexto} numberOfLines={2}>
              {semRede
                ? 'Sem conexão — tocando o que está baixado no iPhone.'
                : `${doc.status_detalhe || 'Acrescentando páginas'}. O livro segue aberto.`}
            </Text>
          </View>
        ) : null}

        {/* Texto | Páginas — o controle segmentado NATIVO do iOS, na ordem da
            direção escolhida (21/12): o texto vem primeiro. A visão que abre
            continua a de Páginas, como antes. */}
        <Segmentado
          valores={['Texto', 'Páginas']}
          indice={viewMode === 'text' ? 0 : 1}
          aoMudar={(i) => setViewMode(i === 0 ? 'text' : 'pdf')}
          estilo={styles.segmentado}
        />
        <View style={styles.cabecalhoFilete} pointerEvents="none" />
      </View>

      {/* Player flutuante (BlurView absolute bottom) */}
      <View style={[styles.playerFloat, { paddingBottom: insets.bottom + 8 }]} pointerEvents="box-none">
        <Player
          coverId={doc.id}
          capaDesenhada={!temCapaDeLivro(doc)}
          titulo={doc.title}
          chapter={chapterName || `Página ${currentPage}`}
          page={chunk?.page || 1}
          totalPages={doc.total_pages}
          elapsed={elapsed / speed}
          total={total / speed}
          pct={pct}
          isPlaying={isPlaying}
          isLoading={isLoadingAudio}
          onPlayPause={togglePlay}
          onSkip10={skip10}
          onChapterPress={() => toc?.length && setTocOpen(true)}
          onSeekFraction={seekFraction}
          timer={timer}
          onTimer={ligarTimer}
          temCapitulos={!!toc?.length}
          speed={speed}
          onSpeedChange={(s) => {
            setSpeed(s);
            tpSetRate(s).catch(() => {});
          }}
          voice={voice}
          voices={voices}
          onVoiceChange={async (v) => {
            // A mesma voz não recarrega nada (e uma falha de rede esvaziaria
            // um player que estava bom).
            if (v === voiceRef.current) return;
            voiceRef.current = v;
            setVoiceLabel(v);
            saveVoice(v).catch(() => {});
            // O mapa palavra → ponto é POR VOZ: cada voz tem seu ritmo, e o
            // mapa velho mandava o toque na palavra segundos para o lado.
            setPageTimings({});
            // O trecho carregado é da voz antiga: sem zerar isto, o caminho
            // rápido do playChunk faria só um seek e continuaria na voz velha.
            // 🚨 Pausado continua pausado, MAS a faixa já troca: deixar a voz
            //    velha no player fazia o AirPods / a tela de bloqueio retomarem
            //    nela, e no fim do trecho a leitura parava (nextIdx = 0).
            //    Carregando (trecho começando) conta como tocando.
            if (tocandoAvulso()) { esquecerTrecho(); return; }
            // 🚨 Duas trocas seguidas: a 2ª chega com a 1ª ainda carregando.
            //    Herda o alvo dela — ler `posMs` (0 na carga) e «carregando =
            //    tocando» fazia um livro PAUSADO tocar do início do trecho.
            const voo = cargaEmVooRef.current;
            const st = playbackState.state;
            const carregandoNoPlayer = st === State.Loading || st === State.Buffering;
            const tocava = voo ? voo.tocar
              : isPlaying || (carregandoNoPlayer && await TrackPlayer.getPlayWhenReady().catch(() => false));
            const idx = voo ? voo.idx : chunkIdx;
            const tinha = !!voo || soundChunkIdxRef.current >= 0;
            const ult = ultimaCargaRef.current;
            const ms = voo ? voo.ms
              : st === State.Loading && ult && ult.idx === idx ? ult.ms   // seek ainda pendente
              : tinha ? posMs : (retomarMsRef.current ?? 0);
            esquecerTrecho();
            retomarMsRef.current = null;
            if (tocava) await playChunk(idx, ms);
            else if (tinha) await playChunk(idx, ms, false);
            else retomarMsRef.current = ms;
          }}
        />
      </View>

      {/* Sumario — mesma folha do player: sobe, escurece o fundo, fecha no arrasto */}
      <Folha aberta={tocOpen} titulo="Capítulos" aoFechar={() => setTocOpen(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {toc?.map((item, i) => (
            <LinhaFolha
              key={`${item.title}-${item.page}-${i}`}
              texto={item.title}
              direita={String(item.page)}
              ativo={chapterName === item.title}
              subtitulo={item.level > 1}
              recuo={Math.min((item.level - 1) * 16, 48)}
              onPress={() => goToPage(item.page)}
            />
          ))}
          {(!toc || !toc.length) ? (
            <Text style={styles.tocEmpty}>Este livro não tem índice</Text>
          ) : null}
        </ScrollView>
      </Folha>

      <Folha aberta={maisAberto} titulo={doc.title} aoFechar={() => setMaisAberto(false)} fundo="agrupado">
        <ScrollView showsVerticalScrollIndicator={false}>
          <Secao estilo={styles.secaoFolha}>
            <Celula
              icone="bookmark.fill"
              quadro={sis.laranja}
              titulo="Marcadores e notas"
              subtitulo={marcadores?.length ? `${marcadores.length} ${marcadores.length === 1 ? 'marcador' : 'marcadores'}` : 'Marque o trecho que está ouvindo'}
              seta
              onPress={() => { setMaisAberto(false); depoisDeFechar(() => setMarcAberto(true)); }}
            />
            <Celula icone="sparkles" quadro={sis.roxo} titulo="Resumo, perguntas e quiz"
              subtitulo="Inteligência artificial sobre este livro" seta onPress={abrirIa} />
          </Secao>
          <Secao estilo={styles.secaoFolhaUltima}>
            {doc.status === 'pronto' || !doc.status ? (
              <Celula icone="doc.badge.plus" quadro={sis.azul} titulo="Acrescentar páginas"
                subtitulo="Fotos das próximas páginas do livro físico" seta onPress={acrescentar} />
            ) : null}
            <Celula
              icone={baixado && baixado.baixados >= baixado.total && baixado.total > 0 && !baixando
                ? 'checkmark.circle.fill' : 'arrow.down.circle'}
              quadro={sis.verde}
              titulo={rotuloDownload}
              subtitulo={avisoDownload}
              carregando={!!baixando}
              onPress={baixar}
            />
            {baixado && baixado.baixados > 0 && !baixando ? (
              <Celula icone="trash" quadro={sis.vermelho} titulo="Apagar o download"
                subtitulo="Libera espaço; o livro continua na conta" destrutivo onPress={apagarDownload} />
            ) : null}
            {Platform.OS === 'ios' && !semRede ? (
              <Celula icone="pencil" quadro={sis.cinza} titulo="Renomear" onPress={renomear} />
            ) : null}
          </Secao>
        </ScrollView>
      </Folha>

      <Folha aberta={marcAberto} titulo="Marcadores e notas" aoFechar={() => setMarcAberto(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {!semRede ? (
            <LinhaFolha icone="bookmark" texto="Marcar este trecho" aviso={`Página ${currentPage}`}
              ativo={false} onPress={marcarAqui} />
          ) : null}
          {(marcadores ?? []).map((m) => (
            <LinhaFolha
              key={m.id}
              icone="bookmark.fill"
              texto={m.nota || m.trecho}
              aviso={m.nota ? `pág. ${m.pagina} · ${m.trecho}` : undefined}
              direita={m.nota ? undefined : String(m.pagina)}
              ativo={m.chunk_index === chunkIdx}
              onPress={() => opcoesDoMarcador(m)}
            />
          ))}
          {!marcadores?.length ? (
            <Text style={styles.tocEmpty}>
              {semRede ? 'Os marcadores aparecem quando a conexão voltar.' : 'Nenhum marcador ainda.'}
            </Text>
          ) : null}
        </ScrollView>
      </Folha>
    </View>
  );
}

// ===== Página PDF + SVG highlight =====
const PdfPage = memo(function PdfPage({ docId, page, words, isActive, boundaries, activeBIdx, onPress }: {
  docId: string; page: number; words?: Word[]; isActive: boolean;
  boundaries: Boundary[]; activeBIdx: number;
  onPress: (relX: number, relY: number) => void;
}) {
  const c = useTema();
  const v = useVisual();
  const styles = useMemo(() => criarEstilos(c, v), [c, v]);
  let pathD = '';
  if (isActive && words?.length && activeBIdx >= 0 && boundaries.length) {
    const ratio = activeBIdx / boundaries.length;
    const targetIdx = Math.min(Math.floor(ratio * words.length), words.length - 1);
    const [s, e] = sentenceRange(words, targetIdx);
    pathD = buildSentenceD(words, s, e);
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Página ${page}. Toque numa palavra para ouvir a partir dela.`}
      onPress={(e) => {
        const relX = e.nativeEvent.locationX / SCREEN_W;
        const relY = e.nativeEvent.locationY / PAGE_HEIGHT;
        console.log('[tap] page', page, 'relX:', relX.toFixed(3), 'relY:', relY.toFixed(3));
        onPress(relX, relY);
      }}
      style={styles.pageWrap}
    >
      <View pointerEvents="none">
        <Image
          source={pageImageUrl(docId, page)}
          style={styles.pageImg}
          contentFit="fill"
          transition={150}
          cachePolicy="memory-disk"
        />
      </View>
      {pathD ? (
        <Svg
          width={SCREEN_W} height={PAGE_HEIGHT}
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          <Path d={pathD} fill={c.hlSentence} />
        </Svg>
      ) : null}
    </Pressable>
  );
});

// ===== Vista de Texto =====
// 21/12/2026 — o desenho da direção escolhida (mocks Vidro · Papel · Noite):
//   · Vidro: o texto mora num cartão branco de canto grande sobre o lilás;
//   · Papel: o texto vai direto no papel, em serifa (Newsreader), sem cartão;
//   · Noite: escuro, como já era.
// Em todos: cada capítulo abre com a página em versalete no acento e o título
// grande; o que já foi lido fica no cinza secundário; e, tocando, a FRASE em
// leitura ganha o fundo `v.frase` e a PALAVRA falada o fundo `v.palavra`.
//
// 🚨 Nada aqui decide o que toca: as marcas de tempo (`boundaries`) e o índice
//    da palavra (`activeBIdx`) chegam prontos do leitor. Esta parte só ACHA no
//    texto do trecho onde cada marca está, para pintar.

/** Início e fim (em caracteres) de cada marca de tempo dentro do texto do trecho. */
type Faixa = { ini: number; fim: number } | null;

// Distância máxima entre uma palavra achada e a próxima. Sem limite, uma
// marca que não bate («3» lido como «três») faria a busca pular para um «a»
// lá no fim do trecho, e o resto do realce andaria fora de lugar.
const SALTO_MAXIMO = 80;

/** Casa as marcas de tempo com o texto, em ordem. `null` se menos da metade
 *  bateu — aí as marcas não são deste texto (troca de trecho em andamento, ou
 *  o servidor leu outro texto) e o realce cai no trecho inteiro. */
function mapearPalavras(texto: string, marcas: Boundary[]): Faixa[] | null {
  if (!texto || !marcas.length) return null;
  const baixo = texto.toLowerCase();
  const faixas: Faixa[] = [];
  let cursor = 0;
  let achadas = 0;
  for (const m of marcas) {
    const w = (m.text || '').trim().toLowerCase();
    const i = w ? baixo.indexOf(w, cursor) : -1;
    if (i < 0 || i - cursor > SALTO_MAXIMO) { faixas.push(null); continue; }
    faixas.push({ ini: i, fim: i + w.length });
    cursor = i + w.length;
    achadas++;
  }
  return achadas >= Math.max(1, marcas.length / 2) ? faixas : null;
}

const PONTO_FINAL = /[.!?…]/;
const ESPACO = /\s/;
const FECHA = /["”’»)\]]/;

/** A frase que contém a palavra [ini, fim), sem sair de [lo, hi). Quebra de
 *  linha também encerra frase (título, item de lista). */
function fraseEm(t: string, ini: number, fim: number, lo: number, hi: number): [number, number] {
  let a = ini;
  while (a > lo) {
    const ch = t[a - 1];
    if (ch === '\n' || (PONTO_FINAL.test(ch) && ESPACO.test(t[a] ?? ' '))) break;
    a--;
  }
  while (a < ini && ESPACO.test(t[a])) a++;
  let b = fim;
  while (b < hi) {
    const ch = t[b];
    if (ch === '\n') break;
    b++;
    if (PONTO_FINAL.test(ch) && (b >= hi || ESPACO.test(t[b]) || FECHA.test(t[b]))) break;
  }
  while (b < hi && FECHA.test(t[b])) b++;
  return [a, b];
}

// Mesma normalização de src/lib/capitulo.ts: sem acento, sem pontuação.
const normal = (t: string) =>
  String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
const LETRA = /[0-9A-Za-zÀ-ÖØ-öø-ÿ]/;
const SEPARA_TITULO = /[\s:.;—–-]/;

/** O servidor começa um trecho novo em cada título do sumário, e o texto do
 *  trecho ABRE com o título. Devolve onde o título acaba e onde o corpo
 *  começa — para o título virar cabeçalho sem aparecer duas vezes.
 *  `{ titulo: 0 }` = o trecho não abre com o título (PDF que não bateu). */
function cortarTitulo(texto: string, titulo: string): { titulo: number; corpo: number } {
  const alvo = normal(titulo);
  if (!alvo) return { titulo: 0, corpo: 0 };
  const max = Math.min(texto.length, titulo.length * 2 + 16);
  for (let k = 1; k <= max; k++) {
    if (LETRA.test(texto[k] ?? '')) continue;          // só corta em fim de palavra
    if (normal(texto.slice(0, k)) === alvo) {
      let j = k;
      while (j < texto.length && SEPARA_TITULO.test(texto[j])) j++;
      return { titulo: k, corpo: j };
    }
  }
  return { titulo: 0, corpo: 0 };
}

/** Abertura de capítulo: o título do sumário e onde ele está no texto. */
type Abertura = { titulo: string; nivel: number; corte: { titulo: number; corpo: number } };
type SecaoTexto = { trechos: Chunk[] };

/** Pinta o pedaço [de, ate) do texto com a frase e a palavra em leitura.
 *  A palavra vai DENTRO da frase: o fundo dela cobre o da frase só ali. */
function pintar(
  t: string, de: number, ate: number,
  f0: number, f1: number, p0: number, p1: number,
  estFrase: StyleProp<TextStyle>, estPalavra: StyleProp<TextStyle>,
): React.ReactNode {
  if (f0 < 0 || f1 <= de || f0 >= ate) return t.slice(de, ate);
  const s0 = Math.max(f0, de);
  const s1 = Math.min(f1, ate);
  const dentro: React.ReactNode[] = [];
  if (p0 >= 0 && p1 > s0 && p0 < s1) {
    const w0 = Math.max(p0, s0);
    const w1 = Math.min(p1, s1);
    if (w0 > s0) dentro.push(t.slice(s0, w0));
    dentro.push(<Text key="palavra" style={estPalavra}>{t.slice(w0, w1)}</Text>);
    if (s1 > w1) dentro.push(t.slice(w1, s1));
  } else {
    dentro.push(t.slice(s0, s1));
  }
  return [
    s0 > de ? t.slice(de, s0) : null,
    <Text key="frase" style={estFrase}>{dentro}</Text>,
    ate > s1 ? t.slice(s1, ate) : null,
  ];
}

type EstadoTrecho = 'lido' | 'atual' | 'adiante';

/** Um trecho do texto. Memorizado: o leitor renderiza a cada 250 ms (o
 *  relógio do player), e só o trecho em leitura precisa se repintar. */
const LinhaTexto = memo(function LinhaTexto({
  trecho, estado, f0, f1, p0, p1, abertura, styles, aoTocar, aoMedir,
}: {
  trecho: Chunk; estado: EstadoTrecho;
  /** Frase e palavra em leitura (caracteres no texto); -1 = sem realce fino. */
  f0: number; f1: number; p0: number; p1: number;
  abertura?: Abertura;
  styles: ReturnType<typeof criarEstilos>;
  aoTocar: (idx: number) => void;
  aoMedir: (idx: number, y: number) => void;
}) {
  const t = trecho.text;
  const atual = estado === 'atual';
  // Sem palavra localizada (parado, ou marcas ainda chegando): o trecho
  // inteiro leva o fundo da frase — o mesmo sinal de antes, «é aqui».
  const blocoInteiro = atual && f0 < 0;
  const corCorpo = estado === 'lido' ? styles.corLido : atual ? styles.corAtual : styles.corAdiante;
  const cortaTitulo = !!abertura && abertura.corte.titulo > 0;
  const inicioCorpo = cortaTitulo ? abertura!.corte.corpo : 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Ouvir a partir deste trecho"
      accessibilityState={{ selected: atual }}
      onPress={() => aoTocar(trecho.index)}
      onLayout={(e) => aoMedir(trecho.index, e.nativeEvent.layout.y)}
      style={[styles.textChunk, blocoInteiro && styles.textChunkActive]}
    >
      {abertura ? (
        <View style={styles.abertura}>
          <Text style={styles.sobretitulo}>Página {trecho.page}</Text>
          {/* 🚨 «Make useful text selectable» — num leitor, copiar um
              trecho e' basico. Vale para o título também. */}
          <Text selectable accessibilityRole="header"
            style={abertura.nivel > 1 ? styles.tituloSecundario : styles.tituloCapitulo}>
            {cortaTitulo
              ? pintar(t, 0, abertura.corte.titulo, f0, f1, p0, p1, styles.frase, styles.palavra)
              : abertura.titulo}
          </Text>
        </View>
      ) : null}
      {inicioCorpo < t.length ? (
        <Text selectable style={[styles.textBody, corCorpo]}>
          {pintar(t, inicioCorpo, t.length, f0, f1, p0, p1, styles.frase, styles.palavra)}
        </Text>
      ) : null}
    </Pressable>
  );
});

function TextView({
  chunks, chunkIdx, boundaries, activeBIdx, onPlayChunk, bottomPadding, topPadding, toc, capituloDe,
}: {
  chunks: Chunk[]; chunkIdx: number;
  boundaries: Boundary[]; activeBIdx: number;
  onPlayChunk: (idx: number) => void;
  bottomPadding: number;
  /** Altura da barra que flutua por cima: o trecho ativo para logo abaixo dela. */
  topPadding: number;
  toc?: TocItem[];
  /** Capítulo (índice no sumário) de um trecho — o mesmo do player. */
  capituloDe: (idx: number) => number;
}) {
  const c = useTema();
  const v = useVisual();
  const styles = useMemo(() => criarEstilos(c, v), [c, v]);
  const noCartao = v.tema === 'vidro';
  const scrollRef = useRef<ScrollView>(null);
  // A posição de um trecho é relativa ao bloco do capítulo (cartão): a
  // rolagem soma a do bloco com a do trecho dentro dele.
  const ySecao = useRef<Record<number, number>>({});
  const yTrecho = useRef<Record<number, number>>({});
  const jaPosicionou = useRef(false);
  const idxAtual = useRef(chunkIdx);
  idxAtual.current = chunkIdx;

  // Blocos por capítulo + a abertura de cada capítulo.
  const { secoes, secaoDe, aberturas } = useMemo(() => {
    const secoes: SecaoTexto[] = [];
    const secaoDe: Record<number, number> = {};
    const aberturas: Record<number, Abertura> = {};
    let capAnterior = Number.NaN;
    for (const tr of chunks) {
      const cap = capituloDe(tr.index);
      if (cap !== capAnterior || !secoes.length) {
        secoes.push({ trechos: [] });
        if (cap >= 0 && toc?.[cap]) {
          aberturas[tr.index] = {
            titulo: toc[cap].title,
            nivel: toc[cap].level,
            corte: cortarTitulo(tr.text, toc[cap].title),
          };
        }
        capAnterior = cap;
      }
      secoes[secoes.length - 1].trechos.push(tr);
      secaoDe[tr.index] = secoes.length - 1;
    }
    return { secoes, secaoDe, aberturas };
  }, [chunks, capituloDe, toc]);

  const rolarAte = useCallback((idx: number, animado: boolean) => {
    const ys = ySecao.current[secaoDe[idx]];
    const yt = yTrecho.current[idx];
    if (ys == null || yt == null) return false;
    scrollRef.current?.scrollTo({ y: Math.max(0, ys + yt - topPadding - 24), animated: animado });
    return true;
  }, [secaoDe, topPadding]);

  // Quando chunkIdx muda, rola pra posição do chunk ativo
  useEffect(() => { rolarAte(chunkIdx, true); }, [chunkIdx]);

  // Ao abrir a vista de Texto, as medidas chegam DEPOIS do efeito acima: sem
  // isto, quem trocava de Páginas para Texto caía no começo do livro, longe
  // do trecho que estava ouvindo. Uma vez só, sem animação. Num ref: as
  // medidas chegam por callbacks estáveis, e o `rolarAte` tem de ser o atual.
  const posicionarNaAbertura = useRef(() => {});
  posicionarNaAbertura.current = () => {
    if (!jaPosicionou.current && rolarAte(idxAtual.current, false)) jaPosicionou.current = true;
  };

  // Tocar um trecho por um callback estável: o leitor manda uma função nova a
  // cada render, e isso desfaria a memória de todas as linhas.
  const tocarRef = useRef(onPlayChunk);
  tocarRef.current = onPlayChunk;
  const aoTocar = useCallback((i: number) => tocarRef.current(i), []);
  const aoMedir = useCallback((i: number, y: number) => {
    yTrecho.current[i] = y;
    if (i === idxAtual.current) posicionarNaAbertura.current();
  }, []);

  // Palavra em leitura. Entre duas palavras (pausa da fala, ou o player
  // parado) o índice vem -1: vale a última palavra DESTAS marcas, senão o
  // realce piscaria a cada vírgula.
  const ultima = useRef<{ marcas: Boundary[]; i: number }>({ marcas: [], i: -1 });
  let bi = activeBIdx;
  if (bi >= 0) ultima.current = { marcas: boundaries, i: bi };
  else if (ultima.current.marcas === boundaries) bi = ultima.current.i;

  const textoAtual = chunks[chunkIdx]?.text ?? '';
  const faixas = useMemo(() => mapearPalavras(textoAtual, boundaries), [textoAtual, boundaries]);
  let palavra: Faixa = null;
  if (faixas && bi >= 0) {
    for (let j = Math.min(bi, faixas.length - 1); j >= 0 && !palavra; j--) palavra = faixas[j];
  }
  let f0 = -1, f1 = -1, p0 = -1, p1 = -1;
  if (palavra) {
    // O título do capítulo é uma frase à parte (não tem ponto final).
    const corte = aberturas[chunkIdx]?.corte;
    const noTitulo = !!corte && corte.titulo > 0 && palavra.ini < corte.titulo;
    const lo = corte && corte.titulo > 0 && !noTitulo ? corte.corpo : 0;
    const hi = noTitulo ? corte!.titulo : textoAtual.length;
    [f0, f1] = fraseEm(textoAtual, palavra.ini, palavra.fim, lo, hi);
    p0 = palavra.ini;
    p1 = palavra.fim;
  }

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.textoFundo}
      contentContainerStyle={{ paddingTop: topPadding + espaco.padrao, paddingBottom: bottomPadding }}
      showsVerticalScrollIndicator={false}
    >
      {secoes.map((s, si) => (
        <View
          key={s.trechos[0]?.index ?? si}
          style={noCartao ? styles.secaoCartao : styles.secaoSolta}
          onLayout={(e) => { ySecao.current[si] = e.nativeEvent.layout.y; posicionarNaAbertura.current(); }}
        >
          {s.trechos.map((tr) => {
            const atual = tr.index === chunkIdx;
            return (
              <LinhaTexto
                key={tr.index}
                trecho={tr}
                estado={atual ? 'atual' : tr.index < chunkIdx ? 'lido' : 'adiante'}
                f0={atual ? f0 : -1}
                f1={atual ? f1 : -1}
                p0={atual ? p0 : -1}
                p1={atual ? p1 : -1}
                abertura={aberturas[tr.index]}
                styles={styles}
                aoTocar={aoTocar}
                aoMedir={aoMedir}
              />
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

const criarEstilos = (c: Paleta, v: Visual) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.fundo },
  center: { alignItems: 'center', justifyContent: 'center', gap: espaco.pequeno },

  // Barra de cima: flutua sobre o conteudo, com desfoque e filete embaixo.
  cabecalho: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingBottom: espaco.pequeno },
  cabecalhoFilete: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    height: StyleSheet.hairlineWidth, backgroundColor: c.separador,
  },
  navBar: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.micro,
    gap: espaco.pequeno,
  },
  // 🚨 Os dois lados com a MESMA largura: so' assim o titulo fica no meio
  //    da tela, e nao no meio do que sobrou entre um botao e dois.
  navLado: { width: 96, flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno },
  navLadoDireito: { justifyContent: 'flex-end' },
  navCentro: { flex: 1, minWidth: 0, alignItems: 'center' },
  // No Papel o nome do livro vai em serifa, como na capa.
  navTitulo: { ...tipo.destaque, ...estiloTitulo(v), color: c.rotulo, textAlign: 'center' },
  navSub: { ...tipo.legenda, color: c.rotulo2, textAlign: 'center', marginTop: 1, fontVariant: ['tabular-nums'] },

  segmentado: { marginHorizontal: espaco.padrao, marginTop: espaco.pequeno },

  paginas: { flex: 1 },
  pageWrap: { marginVertical: 4 },
  pageImg: { width: SCREEN_W, height: PAGE_HEIGHT, backgroundColor: c.fundoSimples },

  // ── Vista de Texto ────────────────────────────────────────────────────
  // Vidro: o lilás de fundo, com o texto no cartão. Papel e Noite: o fundo
  // simples (o papel claro; o preto) e o texto direto nele.
  textoFundo: { flex: 1, backgroundColor: v.tema === 'vidro' ? c.fundo : c.fundoSimples },
  secaoCartao: {
    marginHorizontal: espaco.medio, marginBottom: espaco.padrao,
    paddingHorizontal: 20, paddingTop: 20, paddingBottom: espaco.pequeno,
    backgroundColor: c.celula, borderRadius: v.raioCartao,
    shadowColor: c.sombra, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12,
    elevation: 1,
  },
  // A margem do papel é mais larga: serifa de 20 pede a linha mais curta.
  secaoSolta: {
    paddingHorizontal: v.serifLeitura ? espaco.ar + espaco.micro : espaco.ar,
    marginBottom: espaco.ar,
  },
  abertura: { marginBottom: espaco.medio, gap: espaco.pequeno },
  sobretitulo: {
    ...tipo.legenda, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase',
    color: v.acento,
  },
  tituloCapitulo: { ...tipo.titulo1, ...estiloTitulo(v), color: c.rotulo },
  tituloSecundario: { ...tipo.titulo3, ...estiloTitulo(v), color: c.rotulo },
  textChunk: {
    marginHorizontal: -espaco.medio, paddingHorizontal: espaco.medio, paddingVertical: 6,
    borderRadius: raio.pequeno, marginBottom: espaco.medio,
  },
  // Trecho atual sem a palavra localizada: o bloco inteiro no fundo da frase.
  textChunkActive: { backgroundColor: v.frase },
  // 🚨 Papel: a Newsreader SEM `fontWeight` (o iOS cairia na fonte do sistema).
  //    Corpo de 20/32 — a serifa tem olho menor que o SF e pede um ponto a mais.
  textBody: v.serifLeitura
    ? { fontFamily: v.serifLeitura, fontSize: 20, lineHeight: 32 }
    : { fontSize: 17, lineHeight: 28, letterSpacing: -0.2, fontFamily: fonts.body },
  corAdiante: { color: c.charcoal },
  corAtual: { color: c.rotulo },
  corLido: { color: c.rotulo2 },
  frase: { backgroundColor: v.frase, color: c.rotulo },
  // A palavra falada: pílula no acento. 🚨 No iPhone, fundo de texto ANINHADO
  // não aceita canto redondo (vira atributo do NSAttributedString): o raio só
  // aparece na web de teste. O peso NÃO muda — palavra mais larga empurraria
  // a linha a cada palavra.
  palavra: { backgroundColor: v.palavra, color: v.sobrePalavra, borderRadius: 6 },

  playerFloat: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
    paddingHorizontal: 10, paddingTop: 8,
  },

  // Sumario e marcadores vazios
  tocEmpty: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center', paddingVertical: espaco.ar },
  secaoFolha: { marginBottom: espaco.ar },
  secaoFolhaUltima: { marginBottom: 0 },

  faixa: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno,
    marginHorizontal: espaco.padrao, marginTop: espaco.pequeno,
    paddingHorizontal: espaco.medio, paddingVertical: espaco.pequeno,
    backgroundColor: c.preench, borderRadius: raio.medio,
  },
  faixaTexto: { ...tipo.nota, color: c.rotulo2, flex: 1 },

  erroTitulo: {
    ...tipo.titulo3, ...estiloTitulo(v), color: c.rotulo, textAlign: 'center',
    paddingHorizontal: espaco.heroi, marginTop: espaco.pequeno,
  },
  erroTexto: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center', paddingHorizontal: espaco.heroi },
  erroBotao: { marginTop: espaco.padrao },
});
