// Player do Echo — capsula embaixo + «Tocando agora» em tela cheia.
//
// A referencia e' o player do Music e do Podcasts no iOS 26:
//   · a CAPSULA de vidro acompanha o tema (clara no claro, escura no escuro),
//     com capa pequena, titulo, e os controles como glifos soltos — sem o
//     circulo branco atras do play, que e' desenho de Android;
//   · tocar na capsula (ou puxa-la para cima) abre o «Tocando agora»;
//   · no «Tocando agora», a barra de progresso e' BRANCA e engorda sob o dedo,
//     os controles sao SF Symbols grandes, e o rodape mostra velocidade, voz e
//     timer como no Podcasts — com o VALOR de cada um a' vista;
//   · todo botao responde com mola, nao com opacidade.
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme,
} from 'react-native';
import Animated, {
  Extrapolation, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tipo, espaco, raio, useTema, useAcento } from '@/lib/theme';
import { useMovimentoReduzido, anima } from '@/lib/movimento';
import { vozesPorIdioma, coverUrl, type Voz as VozApi } from '@/lib/api';
import type { Timer } from '@/lib/player';
import { Folha, LinhaFolha, GrupoFolha } from './Folha';
import { Simbolo, type NomeSimbolo } from './Simbolo';
import { Vidro, temVidro } from './Vidro';
import { Capa } from './ios';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const PressavelAnimado = Animated.createAnimatedComponent(Pressable);

// O «Tocando agora» e' escuro nos dois temas, como o do Music.
const BRANCO = '#FFFFFF';
const BRANCO_2 = 'rgba(255,255,255,0.62)';
const BRANCO_3 = 'rgba(255,255,255,0.22)';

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
function Barra({
  pct, largura, alturaRepouso, alturaArrasto, onSeek, mostrarTempos, elapsed, total,
  corCheia, corTrilho, corTempo,
}: {
  pct: number; largura: number; alturaRepouso: number; alturaArrasto: number;
  onSeek: (fracao: number) => void;
  mostrarTempos?: boolean; elapsed?: number; total?: number;
  corCheia: string; corTrilho: string; corTempo?: string;
}) {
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
      fracaoDedo.value = Math.min(1, Math.max(0, ev.x / largura));
      ultimoAviso.value = fracaoDedo.value;
      runOnJS(setPrevia)(fracaoDedo.value);
    })
    .onUpdate((ev) => {
      fracaoDedo.value = Math.min(1, Math.max(0, ev.x / largura));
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

  const tempoMostrado = previa != null && total ? previa * total : elapsed;
  const tempoTexto = previa != null && corTempo ? BRANCO : corTempo;

  return (
    <View>
      <GestureDetector gesture={pan}>
        {/* a area de toque e' bem maior que o traco — 4px nao se acerta com o dedo */}
        <View style={[estilos.barraToque, { width: largura }]} hitSlop={11}
          accessibilityRole="adjustable" accessibilityLabel="Posição no livro"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
          <Animated.View style={[estilos.barraTrilho, { backgroundColor: corTrilho }, trilho]}>
            <Animated.View style={[estilos.barraCheia, { backgroundColor: corCheia }, preenchido]} />
          </Animated.View>
        </View>
      </GestureDetector>

      {mostrarTempos ? (
        <View style={[estilos.temposLinha, { width: largura }]}>
          <Text style={[estilos.tempo, { color: tempoTexto }]}>{fmt(tempoMostrado ?? 0)}</Text>
          <Text style={[estilos.tempo, { color: corTempo }]}>
            −{fmt(Math.max(0, (total ?? 0) - (tempoMostrado ?? 0)))}
          </Text>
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
}) {
  const c = useTema();
  const ac = useAcento();
  const escuro = useColorScheme() === 'dark';
  const [folhaVoz, setFolhaVoz] = useState(false);
  const [folhaVel, setFolhaVel] = useState(false);
  const [folhaTimer, setFolhaTimer] = useState(false);
  const [grandeAberto, setGrandeAberto] = useState(false);
  const [largura, setLargura] = useState(SCREEN_W - 24);

  // O tempo restante do timer anda sozinho: relógio de 15 s só enquanto há timer.
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    if (p.timer?.modo !== 'minutos') return;
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [p.timer]);
  const rotuloTimer = rotuloDoTimer(p.timer, agora);

  const rotuloVoz = p.voices.find(v => v.name === p.voice)?.label
    || p.voice.replace(/^[a-z]{2}-[A-Z]{2}-/, '').replace('Neural', '');
  const rotuloVel = velocidadeLegivel(p.speed);

  // Puxar a capsula para CIMA abre o player grande (atalho; tocar tambem abre).
  const puxar = Gesture.Pan()
    .activeOffsetY([-14, 999])
    .onEnd((ev) => {
      if (ev.translationY < -40 || ev.velocityY < -600) runOnJS(setGrandeAberto)(true);
    });

  const corGlifo = c.rotulo;

  return (
    <>
      <GestureDetector gesture={puxar}>
        <View style={[estilos.capsula, { shadowColor: c.sombra },
          !temVidro() && { borderWidth: StyleSheet.hairlineWidth, borderColor: c.separador }]}
          onLayout={(ev) => setLargura(ev.nativeEvent.layout.width)}>
          <Vidro style={[StyleSheet.absoluteFill, estilos.recorte]} escuro={escuro} raio={RAIO_CAPSULA}
            recuo={escuro ? 'rgba(28,28,30,0.97)' : 'rgba(255,255,255,0.97)'} />

          <View style={estilos.linhaPrincipal}>
            <Pressable onPress={() => setGrandeAberto(true)} hitSlop={4} style={estilos.colunaInfo}
              accessibilityRole="button"
              accessibilityLabel={`${p.chapter}. Página ${p.page} de ${p.totalPages}. Abrir Tocando agora.`}>
              <Capa url={coverUrl(p.coverId)} titulo={p.titulo} largura={34} estilo={estilos.capaMini} />
              <View style={estilos.textos}>
                <Text numberOfLines={1} style={[estilos.capitulo, { color: c.rotulo }]}>{p.chapter}</Text>
                <Text numberOfLines={1} style={[estilos.meta, { color: c.rotulo2 }]}>
                  {fmt(p.elapsed)} · pág {p.page}/{p.totalPages} · {fmt(p.total)}
                  {rotuloTimer ? `  ·  ${rotuloTimer}` : ''}
                </Text>
              </View>
            </Pressable>

            <Botao rotulo="Voltar 10 segundos" onPress={() => p.onSkip10(-1)} style={estilos.alvo}>
              <Simbolo nome="gobackward.10" tamanho={22} cor={corGlifo} peso="medium" />
            </Botao>

            <Botao rotulo={p.isPlaying ? 'Pausar' : 'Tocar'} onPress={p.onPlayPause}
              disabled={p.isLoading} style={estilos.alvo} escala={0.84}>
              {p.isLoading ? <ActivityIndicator color={corGlifo} size="small" />
                : <Simbolo nome={p.isPlaying ? 'pause.fill' : 'play.fill'} tamanho={24} cor={corGlifo} />}
            </Botao>

            <Botao rotulo="Avançar 10 segundos" onPress={() => p.onSkip10(1)} style={estilos.alvo}>
              <Simbolo nome="goforward.10" tamanho={22} cor={corGlifo} peso="medium" />
            </Botao>
          </View>

          {/* O progresso na base da capsula, como no Podcasts — e arrasta. */}
          <View style={estilos.barraMini}>
            <Barra
              pct={p.pct}
              largura={Math.max(40, largura - 2 * espaco.ar)}
              alturaRepouso={3}
              alturaArrasto={7}
              onSeek={p.onSeekFraction}
              corCheia={ac}
              corTrilho={c.preench2}
            />
          </View>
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
              {g.vozes.map(v => (
                <LinhaFolha
                  key={v.name}
                  texto={v.label}
                  aviso={[v.gender, v.aviso].filter(Boolean).join(' · ') || undefined}
                  ativo={p.voice === v.name}
                  onPress={() => { p.onVoiceChange(v.name); setFolhaVoz(false); }}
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
//    do play tem 44pt e divide a linha com mais coisas. Aqui o play tem 72 e a
//    barra ocupa a largura da tela.
function PlayerGrande(p: any) {
  const reduzido = useMovimentoReduzido();
  const ins = useSafeAreaInsets();
  const y = useSharedValue(SCREEN_H);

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
  const larguraBarra = SCREEN_W - 2 * MARGEM_GRANDE;
  // A capa e' de LIVRO (retrato): a altura manda, a largura sai da proporcao.
  const alturaCapa = Math.min(SCREEN_H * 0.4, (SCREEN_W - 2 * MARGEM_GRANDE) / 0.7);

  return (
    <Modal visible={p.aberto} transparent animationType="none" onRequestClose={p.aoFechar} statusBarTranslucent>
      <GestureHandlerRootView style={estilos.raiz}>
        <Animated.View style={[estilos.grande, anim]}>
          <LinearGradient colors={['#3A3A3C', '#1C1C1E', '#0B0B0C']} style={StyleSheet.absoluteFill} />
          <View style={[estilos.grandeMiolo, { paddingTop: ins.top + espaco.pequeno, paddingBottom: ins.bottom + espaco.padrao }]}>
            <GestureDetector gesture={pan}>
              <View style={estilos.grandeTopo}>
                <View style={estilos.puxador} />
                <Botao rotulo="Fechar Tocando agora" onPress={p.aoFechar} style={estilos.alvo}>
                  <Simbolo nome="chevron.down" tamanho={20} cor={BRANCO_2} peso="semibold" />
                </Botao>
              </View>
            </GestureDetector>

            <View style={estilos.grandeCapaCaixa}>
              <Capa url={coverUrl(p.coverId)} titulo={p.titulo} largura={alturaCapa * 0.7} />
            </View>

            <View style={estilos.grandeTexto}>
              <Text numberOfLines={2} style={estilos.grandeTitulo}>{p.titulo}</Text>
              <Pressable onPress={() => { p.aoFechar(); p.onChapterPress(); }} hitSlop={8}
                accessibilityRole="button" accessibilityLabel={`${p.chapter}. Ver capítulos`}>
                <Text numberOfLines={1} style={estilos.grandeCapitulo}>{p.chapter}</Text>
              </Pressable>
            </View>

            <View style={estilos.grandeBarra}>
              <Barra
                pct={p.pct}
                largura={larguraBarra}
                alturaRepouso={6}
                alturaArrasto={12}
                onSeek={p.onSeekFraction}
                mostrarTempos
                elapsed={p.elapsed}
                total={p.total}
                corCheia="rgba(255,255,255,0.86)"
                corTrilho={BRANCO_3}
                corTempo={BRANCO_2}
              />
            </View>

            <View style={estilos.grandeControles}>
              <Botao rotulo="Voltar 10 segundos" onPress={() => p.onSkip10(-1)} style={estilos.pularGrande}>
                <Simbolo nome="gobackward.10" tamanho={34} cor={BRANCO} peso="medium" />
              </Botao>
              <Botao rotulo={p.isPlaying ? 'Pausar' : 'Tocar'} onPress={p.onPlayPause}
                disabled={p.isLoading} style={estilos.tocarGrande} escala={0.88}>
                {p.isLoading ? <ActivityIndicator color={BRANCO} size="large" />
                  : <Simbolo nome={p.isPlaying ? 'pause.fill' : 'play.fill'} tamanho={52} cor={BRANCO} />}
              </Botao>
              <Botao rotulo="Avançar 10 segundos" onPress={() => p.onSkip10(1)} style={estilos.pularGrande}>
                <Simbolo nome="goforward.10" tamanho={34} cor={BRANCO} peso="medium" />
              </Botao>
            </View>

            <View style={estilos.grandeRodape}>
              <Ajuste
                rotulo={`Velocidade: ${p.rotuloVel}. Toque para trocar.`}
                onPress={p.abrirVel}
                legenda="Velocidade"
                destaque={<Text style={estilos.ajusteVelocidade}>{p.rotuloVel}</Text>}
              />
              <Ajuste
                rotulo={`Voz: ${p.rotuloVoz}. Toque para trocar.`}
                onPress={p.abrirVoz}
                legenda={p.rotuloVoz}
                icone="person.wave.2"
              />
              <Ajuste
                rotulo={`Timer para dormir: ${p.rotuloTimer ?? 'desligado'}. Toque para trocar.`}
                onPress={p.abrirTimer}
                legenda={p.rotuloTimer ?? 'Timer'}
                icone={p.rotuloTimer ? 'moon.zzz.fill' : 'moon.zzz'}
                ligado={!!p.rotuloTimer}
              />
            </View>
          </View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Um ajuste do rodape: glifo (ou valor) em cima, legenda embaixo — o do Podcasts. */
function Ajuste({ rotulo, onPress, legenda, icone, destaque, ligado }: {
  rotulo: string; onPress: () => void; legenda: string;
  icone?: NomeSimbolo; destaque?: React.ReactNode; ligado?: boolean;
}) {
  return (
    <Botao rotulo={rotulo} onPress={onPress} style={estilos.ajuste} escala={0.92}>
      <View style={estilos.ajusteGlifo}>
        {destaque ?? (icone ? <Simbolo nome={icone} tamanho={24} cor={ligado ? BRANCO : BRANCO_2} /> : null)}
      </View>
      <Text numberOfLines={1} style={[estilos.ajusteLegenda, ligado && estilos.ajusteLegendaLigada]}>{legenda}</Text>
    </Botao>
  );
}

const RAIO_CAPSULA = 30;
const MARGEM_GRANDE = 28;

const estilos = StyleSheet.create({
  raiz: { flex: 1 },
  // 🚨 Sem `width/height: 100%`: isso quebrou o resto do app onde o pai
  //    nao tem tamanho fixo. Aqui so' centra.
  centrado: { alignItems: 'center', justifyContent: 'center' },
  alvo: { width: 44, height: 44 },

  // capsula
  capsula: {
    // 🚨 SEM `backgroundColor`: no caminho do Liquid Glass quem pinta e' o
    //    iOS. O recuo (sem vidro) poe a cor dentro do `Vidro`.
    borderRadius: RAIO_CAPSULA,
    shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.16, shadowRadius: 20, elevation: 12,
  },
  recorte: { borderRadius: RAIO_CAPSULA, overflow: 'hidden' },
  linhaPrincipal: {
    flexDirection: 'row', alignItems: 'center',
    paddingTop: espaco.pequeno, paddingLeft: espaco.medio, paddingRight: espaco.micro, gap: 2,
  },
  colunaInfo: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: espaco.medio, minHeight: 44 },
  capaMini: { borderRadius: 3 },
  textos: { flex: 1, minWidth: 0 },
  capitulo: { ...tipo.subtitulo, fontWeight: '600' },
  meta: { ...tipo.legenda, marginTop: 1, fontVariant: ['tabular-nums'] },
  barraMini: { alignItems: 'center', paddingBottom: espaco.micro },

  // barra
  // 22 + 11 de folga em cima e embaixo = 44 de alvo real.
  barraToque: { height: 22, justifyContent: 'center' },
  barraTrilho: { overflow: 'hidden', width: '100%' },
  barraCheia: { height: '100%' },
  temposLinha: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  tempo: { ...tipo.legenda, fontWeight: '600', fontVariant: ['tabular-nums'] },

  // tocando agora
  grande: { flex: 1, overflow: 'hidden', borderTopLeftRadius: raio.folha, borderTopRightRadius: raio.folha },
  grandeMiolo: { flex: 1, paddingHorizontal: MARGEM_GRANDE },
  grandeTopo: { alignItems: 'center' },
  puxador: { width: 36, height: 5, borderRadius: 3, backgroundColor: BRANCO_3, marginBottom: 2 },
  grandeCapaCaixa: { alignItems: 'center', marginTop: SCREEN_H > 800 ? espaco.ar : espaco.pequeno },
  grandeTexto: { marginTop: SCREEN_H > 800 ? espaco.secao : espaco.ar },
  grandeTitulo: { ...tipo.titulo3, fontWeight: '700', color: BRANCO },
  grandeCapitulo: { ...tipo.titulo3, fontWeight: '400', color: BRANCO_2, marginTop: 2 },
  grandeBarra: { marginTop: espaco.ar },
  grandeControles: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly',
    marginTop: SCREEN_H > 800 ? espaco.ar : espaco.pequeno,
  },
  pularGrande: { width: 64, height: 64 },
  tocarGrande: { width: 84, height: 84 },
  grandeRodape: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 'auto' },
  ajuste: { flex: 1, minHeight: 56, gap: espaco.micro },
  ajusteGlifo: { height: 28, alignItems: 'center', justifyContent: 'center' },
  ajusteVelocidade: { ...tipo.destaque, color: BRANCO },
  ajusteLegenda: { ...tipo.legenda, color: BRANCO_2, maxWidth: 110 },
  ajusteLegendaLigada: { color: BRANCO, fontWeight: '600' },
});
