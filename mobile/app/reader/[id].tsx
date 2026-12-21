import { useEffect, useRef, useState, useCallback, useMemo, memo } from 'react';
import {
  View, Text, Pressable, ActivityIndicator, FlatList, ScrollView,
  Dimensions, Alert, Platform, StyleSheet, } from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { Toque } from '@/components/Toque';
import { tipo, espaco, raio, useTema, type Paleta } from '@/lib/theme';
import {
  ensurePlayerSetup, loadAndPlay, play as tpPlay, pause as tpPause,
  jumpBy, seekTo as tpSeek, setRate as tpSetRate, definirAvanco,
  tocandoAvulso, pararAvulso, posicaoAntesDoAvulso, limparPlayer,
  ligarTimer, ouvirTimer, timerAtual, pararSeFimDoCapitulo, timerVencido, type Timer,
} from '@/lib/player';
import {
  getDocument, getChunkAudio, getPageWords, getToc, saveProgress,
  audioUrl, pageImageUrl, coverUrl, authHeaders, getVoices, saveVoice,
  listarMarcadores, criarMarcador, editarMarcador, apagarMarcador,
  renomearDocumento, fraseDoErro,
  type Chunk, type Voz, type Marcador,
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
import { colors, fonts } from '@/lib/theme';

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
  const styles = useMemo(() => criarEstilos(c), [c]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const docId = String(id);
  const insets = useSafeAreaInsets();
  const bottomPad = PLAYER_H + insets.bottom + 16;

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
      soundChunkIdxRef.current = -1;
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
      const local = await trechoLocal(docId, idx, voiceRef.current);
      const audio = local ? null : await getChunkAudio(docId, idx, voiceRef.current);
      if (seq !== playSeqRef.current) return;
      setBoundaries(local ? local.marcas : audio!.boundaries);

      const chunk = data.chunks[idx];
      const cap = capituloDe(idx);
      const chapterName = cap >= 0 && toc ? toc[cap].title
        : chunk ? `Página ${chunk.page}` : `Trecho ${idx + 1}`;

      await loadAndPlay(
        {
          url: local ? local.uri : audioUrl(audio!.audio_url),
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
      const nextIdx = soundChunkIdxRef.current + 1;
      if (nextIdx <= 0) return;
      if (nextIdx >= data.chunks.length) {
        await pararSeFimDoCapitulo(true);   // fim do livro: o timer de capítulo desliga
        return;
      }
      // Timer «fim do capítulo»: o capítulo acabou → para AQUI, e o próximo
      // play começa no capítulo seguinte (não repete o fim do anterior).
      if (timerVencido() || await pararSeFimDoCapitulo(capituloDe(nextIdx - 1) !== capituloDe(nextIdx))) {
        soundChunkIdxRef.current = -1;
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
      soundChunkIdxRef.current = -1;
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
        { text: 'Ouvir daqui', onPress: () => { soundChunkIdxRef.current = -1; playChunk(m.chunk_index, 0); } },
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
            <Text style={styles.erroTitulo}>Não consegui abrir este livro</Text>
            <Text style={styles.erroTexto}>
              {semResposta(erroDoLivro) ? 'Sem conexão, e ele não está baixado no iPhone.' : fraseDoErro(erroDoLivro)}
            </Text>
            <Toque rotulo="Voltar para a biblioteca" onPress={() => router.back()} style={styles.erroBotao} alvoMinimo={false}>
              <Text style={styles.erroBotaoTexto}>Voltar</Text>
            </Toque>
          </>
        ) : <ActivityIndicator color={c.ink} />}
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

  return (
    <SafeAreaView style={styles.fill} edges={['top', 'left', 'right']}>
      {/* Barra de navegacao: voltar · titulo · capitulos.
          🚨 Antes: voltar era o TEXTO «‹» num alvo de ~38pt, o titulo tinha 14pt
             (fora da escala) e «Capitulos» nao existia como botao — so' dava
             para chegar tocando no texto do capitulo dentro da pilula, que
             ninguem adivinha. «Ensure that each button clearly communicates
             its purpose.» */}
      <View style={styles.navBar}>
        <Toque rotulo="Voltar para a biblioteca" onPress={() => router.back()} style={styles.navBotao}>
          <Chevron />
        </Toque>

        <View style={styles.navCentro}>
          <Text numberOfLines={1} style={styles.navTitulo}>{doc.title}</Text>
          <Text numberOfLines={1} style={styles.navSub}>
            {chapterName ? `${chapterName} · ` : ''}pág {currentPage} de {doc.total_pages}
          </Text>
        </View>

        <Toque
          rotulo="Capítulos"
          dica={toc?.length ? `${toc.length} capítulos` : 'Este livro não tem índice'}
          onPress={() => setTocOpen(true)}
          disabled={!toc?.length}
          style={styles.navBotao}
        >
          <IconeLista ativo={!!toc?.length} />
        </Toque>

        <Toque
          rotulo="Mais opções"
          dica="Marcadores, inteligência artificial, acrescentar páginas, baixar, renomear"
          onPress={() => setMaisAberto(true)}
          style={styles.navBotao}
        >
          <IconeMais />
        </Toque>
      </View>

      {semRede || acrescentando ? (
        <View style={styles.faixa} accessibilityLiveRegion="polite">
          {acrescentando && !semRede ? <ActivityIndicator size="small" color={c.slate} /> : null}
          <Text style={styles.faixaTexto} numberOfLines={2}>
            {semRede
              ? 'Sem conexão — tocando o que está baixado no iPhone.'
              : `${doc.status_detalhe || 'Acrescentando páginas'}. O livro segue aberto.`}
          </Text>
        </View>
      ) : null}

      {/* Alternador de visao — controle segmentado, largura inteira.
          🚨 Antes os dois botoes tinham ~21pt de altura e 11pt de fonte. */}
      <View style={styles.segmentado}>
        {(['pdf', 'text'] as const).map((m) => {
          const ativo = viewMode === m;
          return (
            <Toque
              key={m}
              rotulo={m === 'pdf' ? 'Ver as páginas do PDF' : 'Ver só o texto'}
              onPress={() => setViewMode(m)}
              escala={0.98}
              alvoMinimo={false}
              style={[styles.segmentoBotao, ativo && styles.segmentoAtivo]}
            >
              <Text style={[styles.segmentoTexto, ativo && styles.segmentoTextoAtivo]}>
                {m === 'pdf' ? 'Páginas' : 'Texto'}
              </Text>
            </Toque>
          );
        })}
      </View>

      {viewMode === 'pdf' ? (
        <FlatList
          ref={flatRef}
          data={Array.from({ length: doc.total_pages }, (_, i) => i + 1)}
          keyExtractor={(p) => String(p)}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: bottomPad }}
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
          docId={docId}
          chunks={data.chunks}
          chunkIdx={chunkIdx}
          boundaries={boundaries}
          activeBIdx={activeBIdx}
          onPlayChunk={(i) => playChunk(i, 0)}
          bottomPadding={bottomPad}
        />
      )}

      {/* Player flutuante (BlurView absolute bottom) */}
      <View style={[styles.playerFloat, { paddingBottom: insets.bottom + 8 }]} pointerEvents="box-none">
        <Player
          coverId={doc.id}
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
            if (tocandoAvulso()) { soundChunkIdxRef.current = -1; return; }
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
            soundChunkIdxRef.current = -1;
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

      <Folha aberta={maisAberto} titulo={doc.title} aoFechar={() => setMaisAberto(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          <LinhaFolha
            texto="Marcadores e notas"
            aviso={marcadores?.length ? `${marcadores.length} ${marcadores.length === 1 ? 'marcador' : 'marcadores'}` : 'Marque o trecho que está ouvindo'}
            ativo={false}
            onPress={() => { setMaisAberto(false); depoisDeFechar(() => setMarcAberto(true)); }}
          />
          <LinhaFolha texto="Resumo, perguntas e quiz" aviso="Inteligência artificial sobre este livro"
            ativo={false} onPress={abrirIa} />
          {doc.status === 'pronto' || !doc.status ? (
            <LinhaFolha texto="Acrescentar páginas" aviso="Fotos das próximas páginas do livro físico"
              ativo={false} onPress={acrescentar} />
          ) : null}
          <LinhaFolha texto={rotuloDownload} aviso={avisoDownload} ativo={false} onPress={baixar} />
          {baixado && baixado.baixados > 0 && !baixando ? (
            <LinhaFolha texto="Apagar o download" aviso="Libera espaço; o livro continua na conta"
              ativo={false} onPress={apagarDownload} />
          ) : null}
          {Platform.OS === 'ios' && !semRede ? (
            <LinhaFolha texto="Renomear" ativo={false} onPress={renomear} />
          ) : null}
        </ScrollView>
      </Folha>

      <Folha aberta={marcAberto} titulo="Marcadores e notas" aoFechar={() => setMarcAberto(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {!semRede ? (
            <LinhaFolha texto="Marcar este trecho" aviso={`Página ${currentPage}`} ativo={false} onPress={marcarAqui} />
          ) : null}
          {(marcadores ?? []).map((m) => (
            <LinhaFolha
              key={m.id}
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
    </SafeAreaView>
  );
}

// ===== Página PDF + SVG highlight =====
const PdfPage = memo(function PdfPage({ docId, page, words, isActive, boundaries, activeBIdx, onPress }: {
  docId: string; page: number; words?: Word[]; isActive: boolean;
  boundaries: Boundary[]; activeBIdx: number;
  onPress: (relX: number, relY: number) => void;
}) {
  const c = useTema();
  const styles = useMemo(() => criarEstilos(c), [c]);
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

// ===== Text view — texto puro, scroll, click pra tocar trecho =====
function TextView({ docId, chunks, chunkIdx, boundaries, activeBIdx, onPlayChunk, bottomPadding }: {
  docId: string; chunks: Chunk[]; chunkIdx: number;
  boundaries: Boundary[]; activeBIdx: number;
  onPlayChunk: (idx: number) => void;
  bottomPadding: number;
}) {
  const c = useTema();
  const styles = useMemo(() => criarEstilos(c), [c]);
  const scrollRef = useRef<ScrollView>(null);
  const offsetsRef = useRef<Record<number, number>>({});

  // Quando chunkIdx muda OU quando a TextView é montada (mudança de view),
  // rola pra posição do chunk ativo
  useEffect(() => {
    const y = offsetsRef.current[chunkIdx];
    if (y != null) {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 80), animated: true });
    }
  }, [chunkIdx]);

  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={[styles.textWrap, { paddingBottom: bottomPadding }]}
      showsVerticalScrollIndicator={false}
    >
      {chunks.map((tr) => {
        const isActive = tr.index === chunkIdx;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ouvir a partir deste trecho"
            key={tr.index}
            onPress={() => onPlayChunk(tr.index)}
            onLayout={(e) => { offsetsRef.current[tr.index] = e.nativeEvent.layout.y; }}
            style={styles.textChunk}
          >
            {/* 🚨 «Make useful text selectable» — num leitor, copiar um
                trecho e' basico, e nao dava. */}
            <Text selectable style={[
              styles.textBody,
              isActive && styles.textBodyActive,
            ]}>
              {tr.text}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ===== Player =====
function Chevron() {
  const c = useTema();
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke={c.ink}
      strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M15 5l-7 7 7 7" />
    </Svg>
  );
}

function IconeMais() {
  const c = useTema();
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill={c.ink}>
      <Path d="M5 10.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4Zm7 0a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4Zm7 0a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4Z" />
    </Svg>
  );
}

function IconeLista({ ativo }: { ativo: boolean }) {
  const c = useTema();
  const tom = ativo ? c.ink : c.mist;
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={tom}
      strokeWidth={1.9} strokeLinecap="round">
      <Path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </Svg>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.snow },
  center: { alignItems: 'center', justifyContent: 'center' },

  navBar: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: espaco.pequeno, paddingVertical: espaco.micro,
    backgroundColor: c.white,
    gap: espaco.pequeno,
  },
  // 🚨 O centro vem DAQUI agora. Antes o `Toque` impunha aos filhos, e
  //    era isso que desmontava todo layout que nao fosse icone.
  navBotao: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  navCentro: { flex: 1, minWidth: 0, alignItems: 'center' },
  navTitulo: { ...tipo.destaque, color: c.ink, textAlign: 'center' },
  navSub: { ...tipo.legenda, color: c.slate, textAlign: 'center', marginTop: 1 },

  segmentado: {
    flexDirection: 'row',
    marginHorizontal: espaco.padrao, marginBottom: espaco.pequeno,
    backgroundColor: c.cloud,
    borderRadius: raio.pequeno, padding: 2, gap: 2,
    borderBottomWidth: 0,
  },
  segmentoBotao: {
    flex: 1, minHeight: 36, borderRadius: 6,
    alignItems: 'center', justifyContent: 'center',
  },
  segmentoAtivo: {
    backgroundColor: c.white,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1, shadowRadius: 3, elevation: 2,
  },
  segmentoTexto: { ...tipo.subtitulo, fontWeight: '600', color: c.slate },
  segmentoTextoAtivo: { color: c.ink },

  pageWrap: { marginVertical: 4 },
  pageImg: { width: SCREEN_W, height: PAGE_HEIGHT, backgroundColor: c.white },

  textWrap: { padding: 24, paddingBottom: 40 },
  textChunk: { marginBottom: 18 },
  textBody: {
    fontSize: 17, lineHeight: 26,
    color: c.charcoal,
    fontFamily: fonts.body,
  },
  textBodyActive: { backgroundColor: c.highlight, color: c.ink },

  playerFloat: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
    paddingHorizontal: 10, paddingTop: 8,
  },





  // Sheet de velocidade

  // TOC sheet
  tocEmpty: { ...tipo.chamada, color: c.slate, textAlign: 'center', paddingVertical: espaco.ar },

  faixa: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno,
    marginHorizontal: espaco.padrao, marginBottom: espaco.pequeno,
    paddingHorizontal: espaco.medio, paddingVertical: espaco.pequeno,
    backgroundColor: c.cloud, borderRadius: raio.pequeno,
  },
  faixaTexto: { ...tipo.nota, color: c.slate, flex: 1 },

  erroTitulo: { ...tipo.destaque, color: c.ink, textAlign: 'center', paddingHorizontal: espaco.heroi },
  erroTexto: { ...tipo.subtitulo, color: c.slate, textAlign: 'center', marginTop: espaco.pequeno, paddingHorizontal: espaco.heroi },
  erroBotao: {
    marginTop: espaco.padrao, minHeight: 44, paddingHorizontal: espaco.padrao,
    borderRadius: raio.medio, backgroundColor: c.ink, alignItems: 'center', justifyContent: 'center',
  },
  erroBotaoTexto: { ...tipo.destaque, color: c.snow },
});
