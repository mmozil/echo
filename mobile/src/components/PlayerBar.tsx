// Player do Echo — capsula embaixo + «Tocando agora» em tela cheia.
//
// 21/12/2026 — o desenho segue o TEMA escolhido na Conta (Vidro, Papel, Noite).
// O comportamento e' um so': mesmos botoes, mesmas folhas, mesmos gestos. So'
// muda a roupa.
//   · VIDRO (padrao): a capsula e' ESCURA e flutua sobre o leitor claro, com a
//     velocidade e a voz em pilulas a' vista e o tocar no lilas do tema. O
//     «Tocando agora» e' a propria capa em tela cheia — a cor do livro com os
//     circulos — e os controles moram numa placa de vidro embaixo.
//   · PAPEL: capsula de papel branco, titulo em serifa, tocar em tinta. O
//     «Tocando agora» e' editorial: a capa de livro grande, titulo serifado,
//     linha fina com o polegar terracota e os ajustes numa regua no pe'.
//   · NOITE: capsula de vidro escuro com a barra ambar. O «Tocando agora»
//     degrada da cor da capa para o preto, como o do Music.
//
// O que vale nos tres (iOS 26, Music e Podcasts):
//   · tocar na capsula (ou puxa-la para cima) abre o «Tocando agora»;
//   · a barra de progresso engorda sob o dedo e arrasta;
//   · velocidade, voz, timer e capitulos com o VALOR de cada um a' vista;
//   · todo botao responde com mola, nao com opacidade.
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import Animated, {
  interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tipo, espaco, raio, useTema, useVisual, corDaCapa, estiloTitulo } from '@/lib/theme';
import { useMovimentoReduzido, anima } from '@/lib/movimento';
import { vozesPorIdioma, coverUrl, type Voz as VozApi } from '@/lib/api';
import type { Timer } from '@/lib/player';
import { Folha, LinhaFolha, GrupoFolha } from './Folha';
import { Simbolo, type NomeSimbolo } from './Simbolo';
import { Vidro, temVidro } from './Vidro';
import { Capa } from './ios';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const PressavelAnimado = Animated.createAnimatedComponent(Pressable);

// Branco sobre superficie escura ou sobre a cor viva do livro.
const BRANCO = '#FFFFFF';
const BRANCO_2 = 'rgba(255,255,255,0.62)';
const BRANCO_3 = 'rgba(255,255,255,0.22)';
const BRANCO_70 = 'rgba(255,255,255,0.7)';

// Mola unica para tudo que e' resposta a dedo: firme, sem balancar.
const MOLA = { damping: 18, stiffness: 220, mass: 0.6 } as const;
// Mola do painel grande: percorre muito espaco, precisa de mais peso.
const MOLA_PAINEL = { damping: 22, stiffness: 180, mass: 0.9 } as const;

// Até 4×, como a web. O player usa o ajuste de tempo «Voice» (vai a 32×).
export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];

// Timer para dormir: minutos, ou parar no fim do capítulo.
export const TIMER_OPCOES: Array<{ valor: number | 'capitulo' | null; rotulo: string }> = [
  { valor: null, rotulo: 'Desligado' },
  { valor: 5, rotulo: '5 min' },
  { valor: 10, rotulo: '10 min' },
  { valor: 15, rotulo: '15 min' },
  { valor: 30, rotulo: '30 min' },
  { valor: 45, rotulo: '45 min' },
  { valor: 60, rotulo: '1 hora' },
  { valor: 'capitulo', rotulo: 'Fim do capítulo' },
];

export type Voz = VozApi;

/** «12 min», «fim do cap.» ou null — o que a cápsula e o painel mostram. */
function rotuloDoTimer(t: Timer | undefined, agora: number): string | null {
  if (!t) return null;
  if (t.modo === 'capitulo') return 'Fim do cap.';
  const min = Math.max(1, Math.ceil((t.ate - agora) / 60_000));
  return `${min} min`;
}

const velocidadeLegivel = (v: number) => `${String(v).replace('.', ',')}×`;

export function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  return `${m}:${String(r).padStart(2, '0')}`;
}

// Cor do livro mais escura / mais clara — o degrade da Noite. Devolve rgb(),
// nunca hex: a cor nasce da capa, nao de uma tabela nova.
function misturar(hex: string, alvo: 0 | 255, quanto: number): string {
  const h = hex.replace('#', '');
  const ch = (i: number) => {
    const v = parseInt(h.slice(i, i + 2), 16);
    return Math.round(v + (alvo - v) * quanto);
  };
  return `rgb(${ch(0)},${ch(2)},${ch(4)})`;
}

// ── Botao com mola ────────────────────────────────────────────────────────
// 🚨 `Pressable` com `opacity` no press nao lê como resposta fisica; o que lê
//    e' a escala. Fica no thread da UI, entao nao engasga com o audio.
function Botao({ children, onPress, style, disabled, escala = 0.86, hitSlop = 8, rotulo }: {
  children: React.ReactNode; onPress: () => void; style?: any;
  disabled?: boolean; escala?: number; hitSlop?: number; rotulo: string;
}) {
  const reduzido = useMovimentoReduzido();
  const alvo = reduzido ? 1 - (1 - escala) * 0.35 : escala;
  const k = useSharedValue(1);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: k.value }] }));
  return (
    <PressavelAnimado
      onPressIn={() => { k.value = anima(alvo, MOLA, reduzido); }}
      onPressOut={() => { k.value = anima(1, MOLA, reduzido); }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={rotulo}
      accessibilityState={{ disabled: !!disabled }}
      style={[estilos.centrado, style, anim]}
    >
      {children}
    </PressavelAnimado>
  );
}

// ── Barra de progresso arrastavel ─────────────────────────────────────────
// 🚨 Durante o arrasto a barra deixa de seguir o audio: senao o dedo e o
//    relogio disputam a mesma posicao e o polegar «escorrega» sozinho.
//
// Sem `largura`, a barra se mede sozinha (a capsula nao tem largura fixa).
// `tempos`: `abaixo` (decorrido e restante sob a barra) ou `lados` (um de cada
// lado, a capsula do Vidro).
function Barra({
  pct, largura, alturaRepouso, alturaArrasto, onSeek, tempos, elapsed, total,
  corCheia, corTrilho, corTempo, corTempoArrasto = BRANCO, corPolegar,
}: {
  pct: number; largura?: number; alturaRepouso: number; alturaArrasto: number;
  onSeek: (fracao: number) => void;
  tempos?: 'abaixo' | 'lados'; elapsed?: number; total?: number;
  corCheia: string; corTrilho: string; corTempo?: string;
  /** Cor do relogio enquanto o dedo arrasta (sobre papel claro, branco some). */
  corTempoArrasto?: string;
  /** Polegar redondo na ponta do progresso — a regua fina do Papel. */
  corPolegar?: string;
}) {
  const [medida, setMedida] = useState(0);
  const w = Math.max(1, largura ?? medida);
  const arrastando = useSharedValue(0);
  const fracaoDedo = useSharedValue(0);
  // 🚨 `runOnJS` a cada quadro do arrasto = ~60 `setState`/s e a barra
  //    engasga. So' avisa o JS quando o dedo andou o bastante para mudar
  //    o relogio na tela.
  const ultimoAviso = useSharedValue(-1);
  const [previa, setPrevia] = useState<number | null>(null);

  const fim = useCallback((f: number) => {
    onSeek(f);
    setPrevia(null);
  }, [onSeek]);

  const pan = Gesture.Pan()
    .minDistance(0)
    .onBegin((ev) => {
      arrastando.value = withTiming(1, { duration: 120 });
      fracaoDedo.value = Math.min(1, Math.max(0, ev.x / w));
      ultimoAviso.value = fracaoDedo.value;
      runOnJS(setPrevia)(fracaoDedo.value);
    })
    .onUpdate((ev) => {
      fracaoDedo.value = Math.min(1, Math.max(0, ev.x / w));
      if (Math.abs(fracaoDedo.value - ultimoAviso.value) > 0.004) {
        ultimoAviso.value = fracaoDedo.value;
        runOnJS(setPrevia)(fracaoDedo.value);
      }
    })
    .onEnd(() => {
      arrastando.value = withTiming(0, { duration: 160 });
      runOnJS(fim)(fracaoDedo.value);
    })
    .onFinalize(() => { arrastando.value = withTiming(0, { duration: 160 }); });

  // A barra do iOS engorda sob o dedo e fica sempre em capsula.
  const trilho = useAnimatedStyle(() => {
    const h = interpolate(arrastando.value, [0, 1], [alturaRepouso, alturaArrasto]);
    return { height: h, borderRadius: h / 2 };
  });

  const preenchido = useAnimatedStyle(() => {
    const f = arrastando.value > 0 ? fracaoDedo.value : pct / 100;
    return { width: `${Math.min(100, Math.max(0, f * 100))}%` };
  });

  const polegar = useAnimatedStyle(() => {
    const f = arrastando.value > 0 ? fracaoDedo.value : pct / 100;
    return {
      left: `${Math.min(100, Math.max(0, f * 100))}%`,
      transform: [{ scale: interpolate(arrastando.value, [0, 1], [1, 1.4]) }],
    };
  });

  const tempoMostrado = previa != null && total ? previa * total : elapsed;
  const corDecorrido = previa != null && corTempo ? corTempoArrasto : corTempo;
  const restante = `−${fmt(Math.max(0, (total ?? 0) - (tempoMostrado ?? 0)))}`;

  const medir = largura == null;
  const trilhoToque = (
    <GestureDetector gesture={pan}>
      {/* a area de toque e' bem maior que o traco — 4px nao se acerta com o dedo */}
      <View
        style={[estilos.barraToque,
          largura != null ? { width: largura } : tempos === 'lados' ? estilos.barraFlex : estilos.barraEstica]}
        onLayout={medir ? (ev) => setMedida(ev.nativeEvent.layout.width) : undefined}
        hitSlop={11}
        accessibilityRole="adjustable" accessibilityLabel="Posição no livro"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
        <Animated.View style={[estilos.barraTrilho, { backgroundColor: corTrilho }, trilho]}>
          <Animated.View style={[estilos.barraCheia, { backgroundColor: corCheia }, preenchido]} />
        </Animated.View>
        {corPolegar ? (
          <Animated.View pointerEvents="none" style={[estilos.polegar, { backgroundColor: corPolegar }, polegar]} />
        ) : null}
      </View>
    </GestureDetector>
  );

  if (tempos === 'lados') {
    return (
      <View style={estilos.barraLados}>
        <Text style={[estilos.tempo, estilos.tempoLado, { color: corDecorrido }]}>{fmt(tempoMostrado ?? 0)}</Text>
        {trilhoToque}
        <Text style={[estilos.tempo, estilos.tempoLado, estilos.tempoDireita, { color: corTempo }]}>{restante}</Text>
      </View>
    );
  }

  return (
    <View style={medir ? estilos.barraEstica : null}>
      {trilhoToque}
      {tempos === 'abaixo' ? (
        <View style={[estilos.temposLinha, largura != null && { width: largura }]}>
          <Text style={[estilos.tempo, { color: corDecorrido }]}>{fmt(tempoMostrado ?? 0)}</Text>
          <Text style={[estilos.tempo, { color: corTempo }]}>{restante}</Text>
        </View>
      ) : null}
    </View>
  );
}

// ── Linha de informacao: pagina e, se houver, o timer com a lua ──────────
// 🚨 O timer ia solto no fim da linha («· 12 min») e se confundia com os
//    tempos do audio. Agora vem com a lua na frente.
function MetaLinha({ texto, timer, cor, estilo }: {
  texto: string; timer: string | null; cor: string; estilo: any;
}) {
  return (
    <View style={estilos.metaLinha}>
      <Text numberOfLines={1} style={[estilo, estilos.metaTexto, { color: cor }]}>{texto}</Text>
      {timer ? (
        <View style={estilos.metaTimer}>
          <Simbolo nome="moon.zzz.fill" tamanho={11} cor={cor} />
          <Text numberOfLines={1} style={[estilo, { color: cor }]}>{timer}</Text>
        </View>
      ) : null}
    </View>
  );
}

// ── O player ──────────────────────────────────────────────────────────────
export function Player(p: {
  coverId: string; titulo: string; chapter: string; page: number; totalPages: number;
  elapsed: number; total: number; pct: number;
  isPlaying: boolean; isLoading: boolean;
  onPlayPause: () => void; onSkip10: (dir: 1 | -1) => void;
  onChapterPress: () => void; onSeekFraction: (f: number) => void;
  speed: number; onSpeedChange: (s: number) => void;
  voice: string; voices: Voz[]; onVoiceChange: (v: string) => void;
  timer?: Timer; onTimer: (op: number | 'capitulo' | null) => void;
  /** Sem sumário não há «fim do capítulo» para esperar — a opção some. */
  temCapitulos?: boolean;
  /** A 1ª página não é capa (PDF curto = folha branca): usa a capa desenhada. */
  capaDesenhada?: boolean;
}) {
  const c = useTema();
  const v = useVisual();
  const [folhaVoz, setFolhaVoz] = useState(false);
  const [folhaVel, setFolhaVel] = useState(false);
  const [folhaTimer, setFolhaTimer] = useState(false);
  const [grandeAberto, setGrandeAberto] = useState(false);

  // O tempo restante do timer anda sozinho: relógio de 15 s só enquanto há timer.
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    if (p.timer?.modo !== 'minutos') return;
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [p.timer]);
  const rotuloTimer = rotuloDoTimer(p.timer, agora);

  const rotuloVoz = p.voices.find(x => x.name === p.voice)?.label
    || p.voice.replace(/^[a-z]{2}-[A-Z]{2}-/, '').replace('Neural', '');
  const rotuloVel = velocidadeLegivel(p.speed);

  // Puxar a capsula para CIMA abre o player grande (atalho; tocar tambem abre).
  const puxar = Gesture.Pan()
    .activeOffsetY([-14, 999])
    .onEnd((ev) => {
      if (ev.translationY < -40 || ev.velocityY < -600) runOnJS(setGrandeAberto)(true);
    });

  const vidro = v.tema === 'vidro';
  const papel = v.tema === 'papel';
  const rotuloInfo = `${p.chapter}. Página ${p.page} de ${p.totalPages}. Abrir Tocando agora.`;
  const capaMini = (largura: number) => (
    <Capa url={coverUrl(p.coverId)} titulo={p.titulo} largura={largura} sem={!!p.capaDesenhada}
      estilo={estilos.capaMini} />
  );

  // ── Cápsula do VIDRO: escura, pílulas de velocidade e voz, tempos nos lados
  const conteudoVidro = (
    <>
      <Pressable onPress={() => setGrandeAberto(true)} hitSlop={4} style={estilos.vidroInfo}
        accessibilityRole="button" accessibilityLabel={rotuloInfo}>
        {capaMini(28)}
        <View style={estilos.textos}>
          <Text numberOfLines={1} style={[estilos.capitulo, { color: BRANCO }]}>{p.chapter}</Text>
          <MetaLinha texto={`pág ${p.page} de ${p.totalPages}`} timer={rotuloTimer} cor={BRANCO_2}
            estilo={estilos.meta} />
        </View>
      </Pressable>

      <View style={estilos.vidroControles}>
        <View style={estilos.vidroLado}>
          <Botao rotulo={`Velocidade: ${rotuloVel}. Toque para trocar.`} onPress={() => setFolhaVel(true)}
            escala={0.92} hitSlop={6} style={estilos.pilula}>
            <Text numberOfLines={1} style={[estilos.pilulaTexto, { color: BRANCO }]}>{rotuloVel}</Text>
          </Botao>
        </View>
        <View style={estilos.vidroCentro}>
          <Botao rotulo="Voltar 10 segundos" onPress={() => p.onSkip10(-1)} style={estilos.alvo}>
            <Simbolo nome="gobackward.10" tamanho={24} cor={BRANCO} peso="medium" />
          </Botao>
          <Botao rotulo={p.isPlaying ? 'Pausar' : 'Tocar'} onPress={p.onPlayPause}
            disabled={p.isLoading} style={[estilos.tocarMini, { backgroundColor: v.acento2 }]} escala={0.88}>
            {p.isLoading ? <ActivityIndicator color={BRANCO} size="small" />
              : <Simbolo nome={p.isPlaying ? 'pause.fill' : 'play.fill'} tamanho={22} cor={BRANCO} />}
          </Botao>
          <Botao rotulo="Avançar 10 segundos" onPress={() => p.onSkip10(1)} style={estilos.alvo}>
            <Simbolo nome="goforward.10" tamanho={24} cor={BRANCO} peso="medium" />
          </Botao>
        </View>
        <View style={[estilos.vidroLado, estilos.vidroLadoDireito]}>
          <Botao rotulo={`Voz: ${rotuloVoz}. Toque para trocar.`} onPress={() => setFolhaVoz(true)}
            escala={0.92} hitSlop={6} style={estilos.pilula}>
            <Text numberOfLines={1} style={[estilos.pilulaTexto, { color: BRANCO }]}>{rotuloVoz}</Text>
          </Botao>
        </View>
      </View>

      {/* O progresso arrasta; decorrido e restante nos lados, como no mock. */}
      <View style={estilos.vidroBarra}>
        <Barra
          pct={p.pct}
          alturaRepouso={4}
          alturaArrasto={8}
          onSeek={p.onSeekFraction}
          tempos="lados"
          elapsed={p.elapsed}
          total={p.total}
          corCheia={BRANCO}
          corTrilho={BRANCO_3}
          corTempo={BRANCO_70}
        />
      </View>
    </>
  );

  // ── Cápsula do PAPEL e da NOITE: uma linha só, capa · texto · controles
  const corGlifo = c.rotulo;
  const conteudoLinha = (
    <>
      <View style={estilos.linhaPrincipal}>
        <Pressable onPress={() => setGrandeAberto(true)} hitSlop={4} style={estilos.colunaInfo}
          accessibilityRole="button" accessibilityLabel={rotuloInfo}>
          {capaMini(34)}
          <View style={estilos.textos}>
            <Text numberOfLines={1}
              style={[papel ? estilos.capituloPapel : estilos.capitulo, { color: c.rotulo }, papel && estiloTitulo(v)]}>
              {p.chapter}
            </Text>
            <MetaLinha texto={`${fmt(p.elapsed)} · pág ${p.page}/${p.totalPages} · ${fmt(p.total)}`}
              timer={rotuloTimer} cor={c.rotulo2} estilo={estilos.meta} />
          </View>
        </Pressable>

        <Botao rotulo="Voltar 10 segundos" onPress={() => p.onSkip10(-1)} style={estilos.alvo}>
          <Simbolo nome="gobackward.10" tamanho={22} cor={corGlifo} peso="medium" />
        </Botao>

        {/* O tocar em circulo de tinta (Papel) ou de luz (Noite): o unico peso da linha. */}
        <Botao rotulo={p.isPlaying ? 'Pausar' : 'Tocar'} onPress={p.onPlayPause}
          disabled={p.isLoading} style={[estilos.tocarLinha, { backgroundColor: c.rotulo }]} escala={0.88}>
          {p.isLoading ? <ActivityIndicator color={c.fundo} size="small" />
            : <Simbolo nome={p.isPlaying ? 'pause.fill' : 'play.fill'} tamanho={19} cor={c.fundo} />}
        </Botao>

        <Botao rotulo="Avançar 10 segundos" onPress={() => p.onSkip10(1)} style={estilos.alvo}>
          <Simbolo nome="goforward.10" tamanho={22} cor={corGlifo} peso="medium" />
        </Botao>
      </View>

      {/* O progresso na base da capsula, como no Podcasts — e arrasta. */}
      <View style={estilos.barraMini}>
        <Barra
          pct={p.pct}
          alturaRepouso={papel ? 2 : 3}
          alturaArrasto={papel ? 6 : 7}
          onSeek={p.onSeekFraction}
          corCheia={v.acento}
          corTrilho={c.preench2}
        />
      </View>
    </>
  );

  // Fundo da capsula: vidro tingido de escuro (Vidro), vidro escuro (Noite)
  // ou papel branco liso (Papel — editorial nao tem vidro).
  const fundoCapsula = papel ? null : (
    <Vidro style={[StyleSheet.absoluteFill, { borderRadius: vidro ? RAIO_VIDRO : RAIO_CAPSULA, overflow: 'hidden' }]}
      escuro raio={vidro ? RAIO_VIDRO : RAIO_CAPSULA}
      tom={vidro ? c.playerBg : undefined}
      recuo={c.playerBgFallback} />
  );

  return (
    <>
      <GestureDetector gesture={puxar}>
        <View style={[
          vidro ? estilos.capsulaVidro : estilos.capsula,
          { shadowColor: c.sombra },
          papel && { backgroundColor: c.celula, borderWidth: StyleSheet.hairlineWidth, borderColor: c.separador },
          !papel && !temVidro() && { borderWidth: StyleSheet.hairlineWidth, borderColor: c.separador },
        ]}>
          {fundoCapsula}
          {vidro ? conteudoVidro : conteudoLinha}
        </View>
      </GestureDetector>

      <PlayerGrande
        {...p}
        aberto={grandeAberto}
        aoFechar={() => setGrandeAberto(false)}
        rotuloVoz={rotuloVoz}
        rotuloVel={rotuloVel}
        rotuloTimer={rotuloTimer}
        abrirVoz={() => setFolhaVoz(true)}
        abrirVel={() => setFolhaVel(true)}
        abrirTimer={() => setFolhaTimer(true)}
      />

      {/* 18 vozes em 6 idiomas não cabem numa folha sem rolagem: grupos por idioma. */}
      <Folha aberta={folhaVoz} titulo="Voz" aoFechar={() => setFolhaVoz(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {vozesPorIdioma(p.voices).map(g => (
            <View key={g.idioma}>
              <GrupoFolha texto={g.idioma} />
              {g.vozes.map(vz => (
                <LinhaFolha
                  key={vz.name}
                  texto={vz.label}
                  aviso={[vz.gender, vz.aviso].filter(Boolean).join(' · ') || undefined}
                  ativo={p.voice === vz.name}
                  onPress={() => { p.onVoiceChange(vz.name); setFolhaVoz(false); }}
                />
              ))}
            </View>
          ))}
        </ScrollView>
      </Folha>

      <Folha aberta={folhaVel} titulo="Velocidade" aoFechar={() => setFolhaVel(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {SPEED_OPTIONS.map(s => (
            <LinhaFolha
              key={s}
              texto={velocidadeLegivel(s)}
              ativo={p.speed === s}
              onPress={() => { p.onSpeedChange(s); setFolhaVel(false); }}
            />
          ))}
        </ScrollView>
      </Folha>

      <Folha aberta={folhaTimer} titulo="Timer para dormir" aoFechar={() => setFolhaTimer(false)}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {TIMER_OPCOES.filter(o => o.valor !== 'capitulo' || p.temCapitulos !== false).map(o => {
            const ativo = o.valor === null ? !p.timer
              : o.valor === 'capitulo' ? p.timer?.modo === 'capitulo'
              : p.timer?.modo === 'minutos' && p.timer.minutos === o.valor;
            return (
              <LinhaFolha
                key={String(o.valor)}
                texto={o.rotulo}
                aviso={ativo && p.timer?.modo === 'minutos' && rotuloTimer ? `faltam ${rotuloTimer}` : undefined}
                ativo={!!ativo}
                onPress={() => { p.onTimer(o.valor); setFolhaTimer(false); }}
              />
            );
          })}
        </ScrollView>
      </Folha>
    </>
  );
}

// ── «Tocando agora» ───────────────────────────────────────────────────────
// 🚨 Este painel existe por causa do «está muito pequeno»: na capsula o alvo
//    do play tem 44pt e divide a linha com mais coisas. Aqui o play tem 76–80
//    e a barra ocupa a largura da tela.
type Ajuste = {
  chave: string; legenda: string; rotulo: string; onPress: () => void;
  valor?: string; icone?: NomeSimbolo; ligado?: boolean; desligado?: boolean;
};

function PlayerGrande(p: any) {
  const c = useTema();
  const v = useVisual();
  const reduzido = useMovimentoReduzido();
  const ins = useSafeAreaInsets();
  const y = useSharedValue(SCREEN_H);
  const [alturaMeio, setAlturaMeio] = useState(0);

  useEffect(() => {
    y.value = p.aberto ? anima(0, MOLA_PAINEL, reduzido) : withTiming(SCREEN_H, { duration: reduzido ? 130 : 200 });
  }, [p.aberto, y, reduzido]);

  const pan = Gesture.Pan()
    .onUpdate((ev) => { y.value = Math.max(0, ev.translationY); })
    .onEnd((ev) => {
      if (ev.translationY > 120 || ev.velocityY > 900) runOnJS(p.aoFechar)();
      else y.value = anima(0, MOLA_PAINEL, reduzido);
    });

  const anim = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));

  const tema: 'vidro' | 'papel' | 'noite' = v.tema;
  const cor = corDaCapa(p.titulo, v.capa);
  const capitulos = () => { p.aoFechar(); p.onChapterPress(); };
  const semSumario = p.temCapitulos === false;

  // Os quatro ajustes — os mesmos do Podcasts, com o VALOR de cada um.
  const ajustes: Ajuste[] = [
    { chave: 'vel', legenda: 'Velocidade', valor: p.rotuloVel, onPress: p.abrirVel,
      rotulo: `Velocidade: ${p.rotuloVel}. Toque para trocar.` },
    { chave: 'voz', legenda: 'Voz', valor: p.rotuloVoz, onPress: p.abrirVoz,
      rotulo: `Voz: ${p.rotuloVoz}. Toque para trocar.` },
    { chave: 'timer', legenda: 'Timer', valor: p.rotuloTimer ?? 'Desligado', ligado: !!p.rotuloTimer,
      onPress: p.abrirTimer, rotulo: `Timer para dormir: ${p.rotuloTimer ?? 'desligado'}. Toque para trocar.` },
    // 🚨 Sem sumário a pílula fica, apagada e DIZENDO por quê — sumir calado
    //    deixa quem procura achando que o app perdeu a função.
    semSumario
      ? { chave: 'cap', legenda: 'Capítulos', valor: 'Nenhum', desligado: true, onPress: () => {},
          rotulo: 'Capítulos: este livro não tem sumário.' }
      : { chave: 'cap', legenda: 'Capítulos', icone: 'list.bullet', onPress: capitulos,
          rotulo: `Capítulos. Agora: ${p.chapter}. Abrir o sumário.` },
  ];

  // Cores por tema. Vidro e Noite: branco sobre cor. Papel: tinta sobre papel.
  // 🚨 No Vidro o texto pequeno vai em branco CHEIO: branco a 80% sobre as cores
  //    das capas caía para 3,7–4,2:1 (medido), abaixo dos 4,5 de texto.
  const t = tema === 'papel'
    ? { texto: c.rotulo, texto2: c.rotulo2, alca: c.seta, cheia: c.rotulo, trilho: c.separador,
        tempo: c.rotulo2, tempoArrasto: c.rotulo, tocarFundo: c.rotulo, tocarGlifo: c.fundo }
    : tema === 'vidro'
    ? { texto: cor.texto, texto2: cor.texto, alca: 'rgba(255,255,255,0.55)', cheia: cor.texto,
        trilho: 'rgba(255,255,255,0.3)', tempo: cor.texto, tempoArrasto: cor.texto,
        tocarFundo: cor.texto, tocarGlifo: cor.fundo }
    : { texto: BRANCO, texto2: BRANCO_70, alca: 'rgba(255,255,255,0.4)', cheia: BRANCO,
        trilho: 'rgba(255,255,255,0.25)', tempo: 'rgba(255,255,255,0.65)', tempoArrasto: BRANCO,
        tocarFundo: BRANCO, tocarGlifo: c.fundo };

  // ── Fundo ───────────────────────────────────────────────────────────────
  const fundo = tema === 'vidro' ? (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: cor.fundo }]}>
      {/* Os circulos da capa desenhada, em tamanho de tela: a tela E' a capa. */}
      <View pointerEvents="none" style={[estilos.circuloGrande, { backgroundColor: cor.enfeite }]} />
      <View pointerEvents="none" style={estilos.circuloPequeno} />
    </View>
  ) : tema === 'papel' ? (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.fundo }]} />
  ) : (
    // Noite: da cor da capa (um pouco mais clara no topo) para quase preto.
    <LinearGradient
      colors={[misturar(cor.fundo, 255, 0.12), misturar(cor.fundo, 0, 0.3), misturar(cor.fundo, 0, 0.82)]}
      locations={[0, 0.42, 1]}
      style={StyleSheet.absoluteFill}
    />
  );

  const larguraUtil = SCREEN_W - 2 * MARGEM_GRANDE;
  // A capa e' de LIVRO (retrato): a altura manda, a largura sai da proporcao.
  const fator = tema === 'papel' ? (SCREEN_H > 800 ? 0.34 : 0.26) : (SCREEN_H > 800 ? 0.38 : 0.3);
  const alturaCapa = Math.min(SCREEN_H * fator, larguraUtil / 0.7);
  // No Vidro a capa (so' a de verdade) ocupa o que sobrar entre o titulo e a placa.
  const larguraCapaVidro = Math.min(SCREEN_W * 0.5, Math.max(0, alturaMeio - 2 * espaco.pequeno) * 0.7);

  const controles = (tamanhoTocar: number, glifoPular: number, glifoTocar: number) => (
    <View style={[estilos.grandeControles, tema === 'vidro' && estilos.grandeControlesVidro]}>
      <Botao rotulo="Voltar 10 segundos" onPress={() => p.onSkip10(-1)} style={estilos.pularGrande}>
        <Simbolo nome="gobackward.10" tamanho={glifoPular} cor={t.texto} peso="medium" />
      </Botao>
      <Botao rotulo={p.isPlaying ? 'Pausar' : 'Tocar'} onPress={p.onPlayPause} disabled={p.isLoading}
        style={[{ width: tamanhoTocar, height: tamanhoTocar, borderRadius: tamanhoTocar / 2, backgroundColor: t.tocarFundo },
          tema !== 'papel' && estilos.tocarSombra]}
        escala={0.9}>
        {p.isLoading ? <ActivityIndicator color={t.tocarGlifo} size="large" />
          : <Simbolo nome={p.isPlaying ? 'pause.fill' : 'play.fill'} tamanho={glifoTocar} cor={t.tocarGlifo} />}
      </Botao>
      <Botao rotulo="Avançar 10 segundos" onPress={() => p.onSkip10(1)} style={estilos.pularGrande}>
        <Simbolo nome="goforward.10" tamanho={glifoPular} cor={t.texto} peso="medium" />
      </Botao>
    </View>
  );

  // ── Os quatro ajustes, no desenho de cada tema ─────────────────────────
  const pilulas = (fundoPilula: string, estiloCaixa: any, estiloValor: any, estiloLegenda: any) => (
    <View style={estilos.pilulasLinha}>
      {ajustes.map(a => (
        <Botao key={a.chave} rotulo={a.rotulo} onPress={a.onPress} disabled={a.desligado} escala={0.94}
          style={[estiloCaixa, { backgroundColor: a.ligado && tema === 'vidro' ? BRANCO_3 : fundoPilula },
            a.desligado && estilos.apagado]}>
          {a.icone ? (
            <View style={estilos.pilulaGlifo}><Simbolo nome={a.icone} tamanho={16} cor={t.texto} peso="semibold" /></View>
          ) : (
            <Text numberOfLines={1}
              style={[estiloValor, { color: a.ligado && tema === 'noite' ? v.acento : t.texto }]}>{a.valor}</Text>
          )}
          <Text numberOfLines={1} style={[estiloLegenda, { color: t.texto2 }]}>{a.legenda}</Text>
        </Botao>
      ))}
    </View>
  );

  const regua = (
    <View style={[estilos.regua, { borderTopColor: c.separador }]}>
      {ajustes.map(a => (
        <Botao key={a.chave} rotulo={a.rotulo} onPress={a.onPress} disabled={a.desligado} escala={0.94}
          style={[estilos.reguaItem, a.desligado && estilos.apagado]}>
          {a.icone ? (
            <View style={estilos.reguaGlifo}><Simbolo nome={a.icone} tamanho={18} cor={c.rotulo} /></View>
          ) : (
            <Text numberOfLines={1}
              style={[estilos.reguaValor, estiloTitulo(v), { color: a.ligado ? v.acento : c.rotulo }]}>{a.valor}</Text>
          )}
          <Text numberOfLines={1} style={[estilos.reguaLegenda, { color: c.rotulo2 }]}>{a.legenda}</Text>
        </Botao>
      ))}
    </View>
  );

  // ── Miolo por tema ──────────────────────────────────────────────────────
  let miolo: React.ReactNode;
  if (tema === 'vidro') {
    const larguraPlaca = SCREEN_W - 2 * espaco.medio - 2 * PLACA_RECUO;
    miolo = (
      <>
        <View style={estilos.vidroCabeca}>
          <Text style={[estilos.vidroSobre, { color: t.texto2 }]}>
            Página {p.page} de {p.totalPages}
          </Text>
          <Pressable onPress={capitulos} hitSlop={8}
            accessibilityRole="button" accessibilityLabel={`${p.chapter}. Ver capítulos`}>
            <Text numberOfLines={3} style={[estilos.vidroTitulo, { color: t.texto }]}>{p.chapter}</Text>
          </Pressable>
          <Text numberOfLines={1} style={[estilos.vidroLivro, { color: t.texto2 }]}>{p.titulo}</Text>
        </View>

        {/* Capa de verdade (livro digital, PDF comprido) entra no meio; a
            desenhada nao — o fundo JA' e' ela. */}
        <View style={estilos.vidroMeio} onLayout={(ev) => setAlturaMeio(ev.nativeEvent.layout.height)}>
          {!p.capaDesenhada && larguraCapaVidro >= 64 ? (
            <Capa url={coverUrl(p.coverId)} titulo={p.titulo} largura={larguraCapaVidro} estilo={estilos.capaGrande} />
          ) : null}
        </View>

        <View style={estilos.placa}>
          <Vidro style={[StyleSheet.absoluteFill, { borderRadius: RAIO_PLACA, overflow: 'hidden' }]}
            variante="clear" escuro={false} tom={PLACA_VIDRO} raio={RAIO_PLACA} recuo={PLACA_VIDRO} />
          <View style={estilos.placaMiolo}>
            <Barra
              pct={p.pct} largura={larguraPlaca} alturaRepouso={6} alturaArrasto={12}
              onSeek={p.onSeekFraction} tempos="abaixo" elapsed={p.elapsed} total={p.total}
              corCheia={t.cheia} corTrilho={t.trilho} corTempo={t.tempo} corTempoArrasto={t.tempoArrasto}
            />
            {controles(80, 32, 30)}
            {pilulas('rgba(255,255,255,0.16)', estilos.pilulaVidro, estilos.pilulaVidroValor, estilos.pilulaVidroLegenda)}
          </View>
        </View>
      </>
    );
  } else if (tema === 'papel') {
    miolo = (
      <>
        <View style={estilos.grandeCapaCaixa}>
          <Capa url={coverUrl(p.coverId)} titulo={p.titulo} largura={alturaCapa * 0.7} sem={!!p.capaDesenhada}
            estilo={estilos.capaGrande} />
        </View>
        <View style={estilos.papelTexto}>
          <Pressable onPress={capitulos} hitSlop={8}
            accessibilityRole="button" accessibilityLabel={`${p.chapter}. Ver capítulos`}>
            <Text numberOfLines={2} style={[estilos.papelTitulo, { color: c.rotulo }, estiloTitulo(v)]}>{p.chapter}</Text>
          </Pressable>
          <Text numberOfLines={1} style={[estilos.papelLivro, { color: c.rotulo2 }, estiloTitulo(v, true)]}>
            {p.titulo}
          </Text>
        </View>
        <View style={estilos.grandeBarra}>
          <Barra
            pct={p.pct} largura={larguraUtil} alturaRepouso={2} alturaArrasto={6}
            onSeek={p.onSeekFraction} tempos="abaixo" elapsed={p.elapsed} total={p.total}
            corCheia={t.cheia} corTrilho={t.trilho} corTempo={t.tempo} corTempoArrasto={t.tempoArrasto}
            corPolegar={v.acento}
          />
        </View>
        {controles(76, 32, 28)}
        {regua}
      </>
    );
  } else {
    miolo = (
      <>
        <View style={estilos.grandeCapaCaixa}>
          <Capa url={coverUrl(p.coverId)} titulo={p.titulo} largura={alturaCapa * 0.7} sem={!!p.capaDesenhada}
            estilo={estilos.capaGrande} />
        </View>
        <View style={estilos.grandeTexto}>
          <Text numberOfLines={2} style={[estilos.noiteTitulo, { color: t.texto }]}>{p.titulo}</Text>
          <Pressable onPress={capitulos} hitSlop={8}
            accessibilityRole="button" accessibilityLabel={`${p.chapter}. Ver capítulos`}>
            <Text numberOfLines={1} style={[estilos.noiteCapitulo, { color: t.texto2 }]}>{p.chapter}</Text>
          </Pressable>
        </View>
        <View style={estilos.grandeBarra}>
          <Barra
            pct={p.pct} largura={larguraUtil} alturaRepouso={6} alturaArrasto={12}
            onSeek={p.onSeekFraction} tempos="abaixo" elapsed={p.elapsed} total={p.total}
            corCheia={t.cheia} corTrilho={t.trilho} corTempo={t.tempo} corTempoArrasto={t.tempoArrasto}
          />
        </View>
        {controles(76, 34, 30)}
        <View style={estilos.noiteRodape}>
          {pilulas('rgba(255,255,255,0.12)', estilos.pilulaNoite, estilos.pilulaNoiteValor, estilos.pilulaNoiteLegenda)}
        </View>
      </>
    );
  }

  return (
    <Modal visible={p.aberto} transparent animationType="none" onRequestClose={p.aoFechar} statusBarTranslucent>
      {/* Relogio e bateria claros sobre a cor do livro; escuros sobre o papel. */}
      <StatusBar style={tema === 'papel' ? 'dark' : 'light'} />
      <GestureHandlerRootView style={estilos.raiz}>
        <Animated.View style={[estilos.grande, anim]}>
          {fundo}
          <View style={[estilos.grandeMiolo, tema === 'vidro' && estilos.grandeMioloVidro,
            { paddingTop: ins.top + espaco.pequeno, paddingBottom: ins.bottom + (tema === 'vidro' ? espaco.medio : espaco.padrao) }]}>
            <GestureDetector gesture={pan}>
              <View style={estilos.grandeTopo}>
                <View style={[estilos.puxador, { backgroundColor: t.alca }]} />
                <Botao rotulo="Fechar Tocando agora" onPress={p.aoFechar} style={estilos.alvo}>
                  <Simbolo nome="chevron.down" tamanho={20} cor={t.texto2} peso="semibold" />
                </Botao>
              </View>
            </GestureDetector>
            {miolo}
          </View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const RAIO_CAPSULA = 30;
const RAIO_VIDRO = 32;
const RAIO_PLACA = 36;
const PLACA_RECUO = 20;
const PLACA_VIDRO = 'rgba(255,255,255,0.18)';
const MARGEM_GRANDE = 28;

const estilos = StyleSheet.create({
  raiz: { flex: 1 },
  // 🚨 Sem `width/height: 100%`: isso quebrou o resto do app onde o pai
  //    nao tem tamanho fixo. Aqui so' centra.
  centrado: { alignItems: 'center', justifyContent: 'center' },
  alvo: { width: 44, height: 44 },
  apagado: { opacity: 0.4 },

  // ── capsula: Papel e Noite (uma linha) ─────────────────────────────────
  capsula: {
    // 🚨 SEM `backgroundColor`: no caminho do Liquid Glass quem pinta e' o
    //    iOS. O recuo (sem vidro) poe a cor dentro do `Vidro`; o Papel pinta
    //    o branco liso por cima deste estilo.
    borderRadius: RAIO_CAPSULA,
    shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.16, shadowRadius: 20, elevation: 12,
  },
  linhaPrincipal: {
    flexDirection: 'row', alignItems: 'center',
    paddingTop: espaco.pequeno, paddingLeft: espaco.medio, paddingRight: espaco.micro, gap: 2,
  },
  colunaInfo: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: espaco.medio, minHeight: 44 },
  capaMini: { shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  textos: { flex: 1, minWidth: 0 },
  capitulo: { ...tipo.subtitulo, fontWeight: '600' },
  capituloPapel: { ...tipo.chamada },
  meta: { ...tipo.legenda, fontVariant: ['tabular-nums'] },
  metaLinha: { flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno, marginTop: 1 },
  metaTexto: { flexShrink: 1 },
  metaTimer: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  tocarLinha: { width: 44, height: 44, borderRadius: 22 },
  barraMini: { paddingHorizontal: espaco.ar, paddingBottom: espaco.micro },

  // ── capsula: Vidro (escura, tres andares) ──────────────────────────────
  // 🚨 Altura TOTAL 124 (8 + 40 + 2 + 48 + 22 + 4): o leitor reserva
  //    `PLAYER_H = 118` + 8 de folga embaixo do texto. Passar de 126 cobre a
  //    ultima linha do livro quando se rola ate' o fim.
  capsulaVidro: {
    borderRadius: RAIO_VIDRO,
    paddingTop: espaco.pequeno, paddingBottom: espaco.micro, paddingHorizontal: espaco.medio,
    shadowOffset: { width: 0, height: 14 }, shadowOpacity: 0.3, shadowRadius: 24, elevation: 14,
  },
  // 40 de altura + 4 de folga (hitSlop) em cima e embaixo = 48 de alvo.
  vidroInfo: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.medio, minHeight: 40, paddingHorizontal: espaco.micro,
  },
  vidroControles: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  vidroLado: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  vidroLadoDireito: { alignItems: 'flex-end' },
  vidroCentro: { flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno, marginHorizontal: espaco.pequeno },
  tocarMini: { width: 48, height: 48, borderRadius: 24 },
  // Pilula de 32 com 6 de folga em cima e embaixo = 44 de alvo.
  pilula: {
    height: 32, minWidth: 44, maxWidth: '100%', paddingHorizontal: espaco.medio,
    borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.14)',
  },
  pilulaTexto: { ...tipo.subtitulo, fontWeight: '700' },
  vidroBarra: { paddingHorizontal: espaco.micro },

  // ── barra ───────────────────────────────────────────────────────────────
  // 22 + 11 de folga em cima e embaixo = 44 de alvo real.
  barraToque: { height: 22, justifyContent: 'center' },
  barraFlex: { flex: 1 },
  barraEstica: { alignSelf: 'stretch' },
  barraTrilho: { overflow: 'hidden', width: '100%' },
  barraCheia: { height: '100%' },
  polegar: { position: 'absolute', top: 5, width: 12, height: 12, marginLeft: -6, borderRadius: 6 },
  barraLados: { flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno },
  temposLinha: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  tempo: { ...tipo.legenda, fontWeight: '600', fontVariant: ['tabular-nums'] },
  tempoLado: { minWidth: 38 },
  tempoDireita: { textAlign: 'right' },

  // ── tocando agora: comum ────────────────────────────────────────────────
  grande: { flex: 1, overflow: 'hidden', borderTopLeftRadius: raio.folha, borderTopRightRadius: raio.folha },
  grandeMiolo: { flex: 1, paddingHorizontal: MARGEM_GRANDE },
  grandeMioloVidro: { paddingHorizontal: espaco.medio },
  grandeTopo: { alignItems: 'center' },
  puxador: { width: 40, height: 5, borderRadius: 3, marginBottom: 2 },
  grandeCapaCaixa: { alignItems: 'center', marginTop: SCREEN_H > 800 ? espaco.ar : espaco.pequeno },
  capaGrande: { shadowOffset: { width: 0, height: 18 }, shadowOpacity: 0.32, shadowRadius: 24, elevation: 10 },
  grandeBarra: { marginTop: espaco.ar },
  grandeControles: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly',
    marginTop: SCREEN_H > 800 ? espaco.ar : espaco.pequeno,
  },
  grandeControlesVidro: { justifyContent: 'center', gap: 40, marginTop: 0 },
  pularGrande: { width: 56, height: 56 },
  tocarSombra: { shadowColor: 'rgba(0,0,0,0.6)', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.3, shadowRadius: 24 },
  pilulasLinha: { flexDirection: 'row', gap: espaco.pequeno },

  // ── tocando agora: Vidro ────────────────────────────────────────────────
  circuloGrande: {
    position: 'absolute', width: SCREEN_W * 1.08, height: SCREEN_W * 1.08, borderRadius: SCREEN_W,
    top: SCREEN_H * 0.05, right: -SCREEN_W * 0.31, opacity: 0.7,
  },
  circuloPequeno: {
    position: 'absolute', width: SCREEN_W * 0.72, height: SCREEN_W * 0.72, borderRadius: SCREEN_W,
    top: SCREEN_H * 0.34, left: -SCREEN_W * 0.23, backgroundColor: 'rgba(255,255,255,0.16)',
  },
  vidroCabeca: { alignItems: 'center', paddingHorizontal: espaco.medio, marginTop: espaco.padrao },
  vidroSobre: { ...tipo.nota, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1.3 },
  // 34 da escala (o mock pede 40): 800 e entrelinha justa fazem o peso.
  vidroTitulo: { ...tipo.tituloGrande, fontWeight: '800', letterSpacing: -0.6, textAlign: 'center', marginTop: espaco.pequeno },
  vidroLivro: { ...tipo.chamada, fontWeight: '600', textAlign: 'center', marginTop: espaco.pequeno },
  vidroMeio: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: espaco.pequeno },
  placa: {
    borderRadius: RAIO_PLACA, overflow: 'hidden',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)',
  },
  placaMiolo: { paddingTop: 22, paddingBottom: PLACA_RECUO, paddingHorizontal: PLACA_RECUO, gap: 18 },
  pilulaVidro: { flex: 1, height: 54, borderRadius: 18, gap: 1, paddingHorizontal: espaco.micro },
  pilulaVidroValor: { ...tipo.nota, fontWeight: '800' },
  pilulaVidroLegenda: { ...tipo.legenda2, fontWeight: '600' },
  pilulaGlifo: { height: 18, alignItems: 'center', justifyContent: 'center' },

  // ── tocando agora: Papel ────────────────────────────────────────────────
  papelTexto: { alignItems: 'center', marginTop: SCREEN_H > 800 ? espaco.secao : espaco.ar },
  papelTitulo: { ...tipo.titulo1, textAlign: 'center' },
  papelLivro: { ...tipo.corpo, textAlign: 'center', marginTop: espaco.micro },
  regua: {
    flexDirection: 'row', marginTop: 'auto', paddingTop: espaco.padrao,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  reguaItem: { flex: 1, minHeight: 52, gap: 2, paddingHorizontal: 2 },
  reguaValor: { ...tipo.corpo, fontWeight: '500' },
  reguaGlifo: { height: 22, alignItems: 'center', justifyContent: 'center' },
  reguaLegenda: { ...tipo.legenda2, textTransform: 'uppercase', letterSpacing: 0.8 },

  // ── tocando agora: Noite ────────────────────────────────────────────────
  grandeTexto: { marginTop: SCREEN_H > 800 ? espaco.secao : espaco.ar },
  noiteTitulo: { ...tipo.titulo2 },
  noiteCapitulo: { ...tipo.corpo, marginTop: 2 },
  noiteRodape: { marginTop: 'auto' },
  pilulaNoite: { flex: 1, height: 56, borderRadius: 16, gap: 2, paddingHorizontal: espaco.micro },
  pilulaNoiteValor: { ...tipo.subtitulo, fontWeight: '700' },
  pilulaNoiteLegenda: { ...tipo.legenda2 },
});
