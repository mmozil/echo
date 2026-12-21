// Kit de interface no padrao da Apple (iOS 26).
//
// Por que existe (21/12/2026): o dono abriu o build 14 e disse «esta' muito
// feio — faca seguir o padrao da Apple: botoes, cards, listas, efeitos». Cada
// tela desenhava os proprios botoes e listas, com cara de web: link
// sublinhado, abas com traco embaixo, linha sem icone, capa de livro com canto
// de 24. Aqui fica UMA versao de cada peca, com a medida do iOS, e as telas so'
// montam.
//
//   BotaoVidro   botao redondo de barra, em Liquid Glass (44 pt)
//   Botao        capsula: preenchido · tingido · cinza · texto
//   Secao/Celula lista agrupada com recuo — o desenho dos Ajustes do iPhone
//   Segmentado   o UISegmentedControl NATIVO (vira vidro sozinho no iOS 26)
//   BarraTopo    barra que ganha desfoque e titulo quando a tela rola
//   TituloGrande o titulo de 34 pt das telas-raiz
//   Capa         capa de livro: quina de 4 pt, filete e sombra curta
import { Children, cloneElement, isValidElement, useState } from 'react';
import {
  ActivityIndicator, Platform, Pressable, StyleSheet, Text, View,
  type StyleProp, type TextStyle, type ViewStyle,
} from 'react-native';
import Animated, {
  interpolate, useAnimatedProps, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue,
  Extrapolation, type SharedValue,
} from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SegmentedControl from '@react-native-segmented-control/segmented-control';
import {
  tipo, espaco, raio, perigo, useTema, useAcento, acentoSuave, useVisual, corDaCapa, estiloTitulo, FONTES,
} from '@/lib/theme';
import { Simbolo, type NomeSimbolo } from './Simbolo';
import { Toque } from './Toque';
import { Vidro, temVidro } from './Vidro';

export { Simbolo, type NomeSimbolo };

// ── BotaoVidro ────────────────────────────────────────────────────────────
// Os botoes da barra no iOS 26 sao circulos de vidro de 44 pt com o simbolo
// no peso do texto. Com `tom`, vira o botao PROEMINENTE (vidro tingido, glifo
// branco) — um por tela, para a acao principal.
export function BotaoVidro({
  simbolo, rotulo, dica, onPress, tom, tamanho = 44, desabilitado, children,
}: {
  simbolo?: NomeSimbolo;
  rotulo: string;
  dica?: string;
  onPress: () => void;
  tom?: string;
  tamanho?: number;
  desabilitado?: boolean;
  children?: React.ReactNode;
}) {
  const c = useTema();
  const v = useVisual();
  const escuro = v.escuro;
  const r = tamanho / 2;
  // Sobre o acento da Noite (âmbar), glifo preto: branco ali fica a 2,1:1.
  const corGlifo = tom ? (tom === v.acento ? v.sobreAcento : '#FFFFFF') : c.rotulo;
  return (
    <Toque
      rotulo={rotulo}
      dica={dica}
      onPress={onPress}
      disabled={desabilitado}
      escala={0.9}
      vibrar
      style={[
        e.vidroBotao,
        { width: tamanho, height: tamanho, borderRadius: r },
        Platform.OS !== 'ios' && !tom && { shadowColor: c.sombra },
        !temVidro() && !tom && { borderWidth: StyleSheet.hairlineWidth, borderColor: c.separador },
        desabilitado && e.apagado,
      ]}
    >
      <Vidro
        style={[StyleSheet.absoluteFill, { borderRadius: r, overflow: 'hidden' }]}
        escuro={escuro}
        tom={tom}
        raio={r}
        recuo={tom ?? (escuro ? '#2C2C2E' : '#FFFFFF')}
      />
      {/* 🚨 O glifo vai numa View: na web, elemento com `position: absolute`
          (o vidro) pinta POR CIMA de irmao sem posicao, e o «+» sumia. */}
      <View pointerEvents="none" style={e.vidroGlifo}>
        {children ?? (simbolo ? <Simbolo nome={simbolo} tamanho={19} cor={corGlifo} peso="semibold" /> : null)}
      </View>
    </Toque>
  );
}

// ── Botao ─────────────────────────────────────────────────────────────────
// As quatro formas de botao do iOS, em capsula (iOS 26):
//   preenchido — a acao principal da tela (uma so')
//   tingido    — acao importante que nao e' a principal (fundo do acento a 15%)
//   cinza      — acao secundaria (fundo cinza, texto no acento)
//   texto      — acao terciaria, sem fundo (o «link» do iOS; NUNCA sublinhado)
export type VarianteBotao = 'preenchido' | 'tingido' | 'cinza' | 'texto';
export type TamanhoBotao = 'grande' | 'medio' | 'pequeno';

const ALTURA: Record<TamanhoBotao, number> = { grande: 50, medio: 36, pequeno: 30 };

export function Botao({
  titulo, onPress, variante = 'preenchido', tamanho = 'grande', icone, destrutivo,
  carregando, desabilitado, cheio = false, rotulo, dica, estilo,
}: {
  titulo: string;
  onPress: () => void;
  variante?: VarianteBotao;
  tamanho?: TamanhoBotao;
  icone?: NomeSimbolo;
  destrutivo?: boolean;
  carregando?: boolean;
  desabilitado?: boolean;
  /** Ocupa a largura toda (botao de rodape, de formulario). */
  cheio?: boolean;
  rotulo?: string;
  dica?: string;
  estilo?: StyleProp<ViewStyle>;
}) {
  const c = useTema();
  const ac = useAcento();
  const v = useVisual();
  const base = destrutivo ? perigo : ac;
  const fundo = variante === 'preenchido' ? base
    : variante === 'tingido' ? acentoSuave(base, 0.15)
    : variante === 'cinza' ? c.preench2
    : 'transparent';
  const corTexto = variante === 'preenchido' ? (destrutivo ? '#FFFFFF' : v.sobreAcento) : base;
  const altura = ALTURA[tamanho];
  const texto: TextStyle = tamanho === 'grande' ? e.botaoTextoG : tamanho === 'medio' ? e.botaoTextoM : e.botaoTextoP;
  const morto = desabilitado || carregando;

  return (
    <Toque
      rotulo={rotulo ?? titulo}
      dica={dica}
      onPress={onPress}
      disabled={morto}
      escala={0.97}
      vibrar={variante === 'preenchido'}
      // Os pequenos ficam com 30/36 de desenho; o alvo de 44 vem da folga.
      alvoMinimo={tamanho === 'grande'}
      style={[
        e.botao,
        {
          minHeight: altura, borderRadius: altura / 2, backgroundColor: fundo,
          paddingHorizontal: variante === 'texto' ? espaco.pequeno : tamanho === 'grande' ? espaco.ar : espaco.padrao,
        },
        cheio ? e.botaoCheio : e.botaoSolto,
        desabilitado && e.apagado,
        estilo,
      ]}
    >
      {carregando ? (
        <ActivityIndicator color={corTexto} />
      ) : (
        <>
          {icone ? <Simbolo nome={icone} tamanho={tamanho === 'grande' ? 19 : 15} cor={corTexto} peso="semibold" /> : null}
          <Text numberOfLines={1} style={[texto, { color: corTexto }]}>{titulo}</Text>
        </>
      )}
    </Toque>
  );
}

// ── Lista agrupada com recuo ──────────────────────────────────────────────
// O desenho dos Ajustes do iPhone: cabecalho em versalete cinza, celulas
// brancas num bloco de canto redondo, separador que comeca onde o TEXTO
// comeca (nao na borda), e rodape explicativo embaixo.
export function Secao({ titulo, rodape, children, estilo }: {
  titulo?: string;
  rodape?: string;
  children: React.ReactNode;
  estilo?: StyleProp<ViewStyle>;
}) {
  const c = useTema();
  const itens = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[e.secao, estilo]}>
      {titulo ? (
        <Text style={[e.secaoTitulo, { color: c.rotulo2 }]} accessibilityRole="header">{titulo}</Text>
      ) : null}
      <View style={[e.grupo, { backgroundColor: c.celula }]}>
        {itens.map((el, i) => cloneElement(el as React.ReactElement<any>, { separador: i > 0 }))}
      </View>
      {rodape ? <Text style={[e.secaoRodape, { color: c.rotulo2 }]}>{rodape}</Text> : null}
    </View>
  );
}

export function Celula({
  titulo, subtitulo, valor, icone, quadro, corIcone, seta, marcado, destrutivo,
  onPress, onLongPress, desabilitado, carregando, direita, rotulo, dica,
  linhasTitulo = 2, linhasSubtitulo = 3, separador, destaque, centro, children,
}: {
  titulo?: string;
  subtitulo?: string;
  valor?: string;
  icone?: NomeSimbolo;
  /** Cor do quadradinho atras do icone (glifo branco) — o desenho dos Ajustes. */
  quadro?: string;
  /** Sem quadro: cor do glifo solto (padrao: o acento). */
  corIcone?: string;
  seta?: boolean;
  marcado?: boolean;
  destrutivo?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  desabilitado?: boolean;
  carregando?: boolean;
  direita?: React.ReactNode;
  rotulo?: string;
  dica?: string;
  linhasTitulo?: number;
  linhasSubtitulo?: number;
  /** Posto pela `Secao`: desenha o filete de cima. */
  separador?: boolean;
  /** Titulo no acento e em negrito (a linha «em uso»). */
  destaque?: boolean;
  /** Titulo centrado, sem icone — o «Sair» dos Ajustes do iPhone. */
  centro?: boolean;
  children?: React.ReactNode;
}) {
  const c = useTema();
  const ac = useAcento();
  const temIcone = !!icone;
  const recuoSep = temIcone ? espaco.padrao + 30 + espaco.medio : espaco.padrao;
  const corTitulo = destrutivo ? perigo : desabilitado ? c.rotulo3 : destaque ? ac : c.rotulo;

  const corpo = (
    <>
      {separador ? <View style={[e.sep, { left: recuoSep, backgroundColor: c.separador }]} /> : null}
      {temIcone ? (
        quadro ? (
          <View style={[e.quadro, { backgroundColor: quadro }]}>
            <Simbolo nome={icone!} tamanho={18} cor="#FFFFFF" peso="semibold" />
          </View>
        ) : (
          <View style={e.iconeSolto}>
            <Simbolo nome={icone!} tamanho={22} cor={destrutivo ? perigo : corIcone ?? ac} />
          </View>
        )
      ) : null}
      <View style={e.celulaTexto}>
        {titulo ? (
          <Text numberOfLines={linhasTitulo}
            style={[e.celulaTitulo, { color: corTitulo }, destaque && e.celulaTituloForte, centro && e.celulaCentro]}>
            {titulo}
          </Text>
        ) : null}
        {subtitulo ? (
          <Text numberOfLines={linhasSubtitulo} style={[e.celulaSub, { color: c.rotulo2 }]}>{subtitulo}</Text>
        ) : null}
        {children}
      </View>
      {valor ? <Text numberOfLines={1} style={[e.celulaValor, { color: c.rotulo2 }]}>{valor}</Text> : null}
      {direita}
      {carregando ? <ActivityIndicator size="small" color={c.rotulo3} /> : null}
      {marcado && !carregando ? <Simbolo nome="checkmark" tamanho={17} cor={ac} peso="semibold" /> : null}
      {seta ? <Simbolo nome="chevron.right" tamanho={13} cor={c.seta} peso="bold" /> : null}
    </>
  );

  if (!onPress) {
    return <View style={[e.celula, desabilitado && e.apagado]}>{corpo}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress ? () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onLongPress();
      } : undefined}
      disabled={desabilitado}
      accessibilityRole="button"
      accessibilityLabel={rotulo ?? [titulo, valor, marcado ? 'selecionado' : ''].filter(Boolean).join(', ')}
      accessibilityHint={dica}
      accessibilityState={{ disabled: !!desabilitado, selected: !!marcado }}
      style={({ pressed }) => [e.celula, pressed && { backgroundColor: c.realce }, desabilitado && e.apagado]}
    >
      {corpo}
    </Pressable>
  );
}

// ── Segmentado ────────────────────────────────────────────────────────────
// 🚨 NATIVO no iPhone (`UISegmentedControl`): no iOS 26 ele ja' vem em vidro e
//    com a animacao do sistema. Na web de teste o pacote desenha um parecido.
export function Segmentado({ valores, indice, aoMudar, estilo }: {
  valores: string[];
  indice: number;
  aoMudar: (i: number) => void;
  estilo?: StyleProp<ViewStyle>;
}) {
  const escuro = useVisual().escuro;
  return (
    <SegmentedControl
      values={valores}
      selectedIndex={indice}
      onChange={(ev) => {
        const i = ev.nativeEvent.selectedSegmentIndex;
        if (i !== indice) {
          Haptics.selectionAsync().catch(() => {});
          aoMudar(i);
        }
      }}
      appearance={escuro ? 'dark' : 'light'}
      style={[e.segmentado, estilo]}
    />
  );
}

// ── Rolagem + barra de cima ───────────────────────────────────────────────
// No iOS o titulo grande rola com o conteudo e, quando some, a barra de cima
// ganha desfoque, filete e o titulo pequeno no meio. Aqui e' o mesmo efeito:
// a tela passa o `onScroll` para a lista e a `BarraTopo` le' a posicao.
export function useRolagem() {
  const y = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((ev) => { y.value = ev.contentOffset.y; });
  return { y, onScroll };
}

const BlurAnimado = Animated.createAnimatedComponent(BlurView);
export const ALTURA_BARRA = 52;

export function BarraTopo({ titulo, rolagem, limiar = 44, esquerda, direita, sempre = false, recuoTopo }: {
  titulo?: string;
  rolagem?: SharedValue<number>;
  /** Quantos pontos de rolagem ate' a barra ficar inteira. */
  limiar?: number;
  esquerda?: React.ReactNode;
  direita?: React.ReactNode;
  /** Titulo e fundo sempre visiveis (telas sem titulo grande). */
  sempre?: boolean;
  /** Dentro de uma folha (modal) do iOS a barra de status fica FORA: sem recuo. */
  recuoTopo?: number;
}) {
  const c = useTema();
  const escuro = useVisual().escuro;
  const ins = useSafeAreaInsets();
  const zero = useSharedValue(sempre ? limiar : 0);
  const fonte = rolagem ?? zero;

  const fundo = useAnimatedProps(() => ({
    intensity: sempre ? 80 : interpolate(fonte.value, [0, limiar], [0, 80], Extrapolation.CLAMP),
  }));
  const veu = useAnimatedStyle(() => ({
    opacity: sempre ? 1 : interpolate(fonte.value, [limiar * 0.4, limiar], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <View style={[e.barra, { paddingTop: recuoTopo ?? ins.top }]} pointerEvents="box-none">
      {/* 🚨 So' no iOS: la' a intensidade anima de 0 a 80. Fora dele a
          animacao nao chega ao desfoque, que ficava ligado com a tela parada. */}
      {Platform.OS === 'ios' ? (
        <BlurAnimado
          animatedProps={fundo}
          tint={escuro ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      ) : null}
      {/* Fora do iOS, um veu da cor do fundo faz o papel do desfoque. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, veu,
        { backgroundColor: Platform.OS === 'ios' ? 'transparent' : (escuro ? 'rgba(0,0,0,0.82)' : 'rgba(242,242,247,0.86)') }]} />
      <Animated.View pointerEvents="none" style={[e.barraFilete, veu, { backgroundColor: c.separador }]} />
      <View style={e.barraLinha} pointerEvents="box-none">
        <View style={e.barraLado} pointerEvents="box-none">{esquerda}</View>
        {titulo ? (
          <Animated.Text numberOfLines={1} style={[e.barraTitulo, { color: c.rotulo }, veu]}
            accessibilityRole="header">
            {titulo}
          </Animated.Text>
        ) : <View style={e.barraMeio} />}
        <View style={[e.barraLado, e.barraLadoDireito]} pointerEvents="box-none">{direita}</View>
      </View>
    </View>
  );
}

/** O titulo de 34 pt que abre as telas-raiz. Vai DENTRO da lista, e rola.
 *  `direita`: o avatar da conta (e o «+»), na linha do titulo — como no
 *  Music, no Podcasts e na App Store. `sobre`: a linha pequena de cima
 *  («Boa tarde»). No Papel, o titulo e' serifado. */
export function TituloGrande({ children, sub, sobre, direita }: {
  children: string; sub?: string; sobre?: string; direita?: React.ReactNode;
}) {
  const c = useTema();
  const v = useVisual();
  return (
    <View style={e.tituloGrandeCaixa}>
      {sobre ? <Text style={[e.tituloGrandeSobre, { color: c.rotulo2 }]}>{sobre}</Text> : null}
      <View style={e.tituloGrandeLinha}>
        <Text numberOfLines={1} style={[e.tituloGrande, { color: c.rotulo }, estiloTitulo(v), e.tituloGrandeTexto]}
          accessibilityRole="header">{children}</Text>
        {direita ? <View style={e.tituloGrandeDireita}>{direita}</View> : null}
      </View>
      {sub ? <Text style={[e.tituloGrandeSub, { color: c.rotulo2 }]}>{sub}</Text> : null}
    </View>
  );
}

// ── Avatar da conta ───────────────────────────────────────────────────────
// O lugar dos ajustes no iPhone: o retrato da conta no canto do titulo
// (Music, Podcasts, App Store, Fotos). Sem foto, as iniciais num circulo
// cinza em degrade — o desenho do Contatos.
export function Avatar({ nome, onPress, tamanho = 36 }: {
  nome?: string;
  /** Sem `onPress`, so' o retrato (o topo da propria Conta). */
  onPress?: () => void;
  tamanho?: number;
}) {
  const iniciais = (nome || '').trim().split(/\s+/).filter(Boolean)
    .map(p => p[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
  const retrato = (
    <LinearGradient colors={['#A5A9B3', '#858993']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }}
      style={{ width: tamanho, height: tamanho, borderRadius: tamanho / 2, alignItems: 'center', justifyContent: 'center' }}>
      {iniciais ? (
        <Text style={[e.avatarTexto, tamanho >= 56 && e.avatarTextoGrande]}>{iniciais}</Text>
      ) : (
        <Simbolo nome="person.fill" tamanho={tamanho * 0.5} cor="#FFFFFF" />
      )}
    </LinearGradient>
  );
  if (!onPress) return <View accessible={false}>{retrato}</View>;
  return (
    <Toque
      rotulo="Conta e ajustes"
      dica="Aparência, voz da leitura e sair"
      onPress={onPress}
      escala={0.9}
      vibrar
      style={e.avatarAlvo}
    >
      {retrato}
    </Toque>
  );
}

// ── Capa de livro ─────────────────────────────────────────────────────────
// 🚨 21/12/2026 — a «capa» era a 1ª pagina do PDF: folha branca com letra
//    miuda. A biblioteca virava uma grade de papel em branco, e foi o que
//    mais pesou no «esta' feio». Agora so' vai a imagem quando ela E' uma
//    capa (`temCapaDeLivro`); o resto ganha capa DESENHADA, no estilo do
//    tema, com a cor tirada do titulo — sempre a mesma para o mesmo livro.
//   · Vidro: bloco de cor viva com circulos e o titulo em negrito.
//   · Papel e Noite: capa de livro — moldura fina, titulo em serifa italica
//     e o autor em versalete.
// Tamanho do titulo sai da LARGURA da capa, preso a' escala do iOS.
const ESCALA_CAPA: Array<[number, number, number]> = [
  // [largura minima, fonte, entrelinha]
  [170, 20, 25], [140, 17, 22], [110, 15, 20], [86, 13, 18], [60, 12, 16], [0, 11, 13],
];
const medidaCapa = (w: number) => ESCALA_CAPA.find(([min]) => w >= min) ?? ESCALA_CAPA[ESCALA_CAPA.length - 1];

export function Capa({ url, titulo, autor, largura, proporcao = 0.7, sem = false, mudo = false, estilo, children }: {
  url?: string | { uri: string; headers?: Record<string, string> };
  titulo: string;
  autor?: string;
  largura?: number;
  proporcao?: number;
  /** Força a capa desenhada (sem capa no servidor, ou a 1ª pagina nao e' capa). */
  sem?: boolean;
  /** So' a cor, sem o titulo desenhado — por baixo de um aviso («Preparando»). */
  mudo?: boolean;
  estilo?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const c = useTema();
  const v = useVisual();
  const [falhou, setFalhou] = useState(false);
  const [w, setW] = useState(largura ?? 0);
  const gerada = sem || falhou || !url;
  const r = v.capa === 'grafica' ? raio.capaGrafica : raio.capa;
  return (
    <View
      onLayout={largura == null ? (ev) => setW(ev.nativeEvent.layout.width) : undefined}
      style={[e.capa, { aspectRatio: proporcao, shadowColor: c.sombra, borderRadius: r },
        largura != null && { width: largura }, estilo]}
    >
      <View style={[e.capaMiolo, { borderRadius: r, borderColor: gerada ? 'transparent' : c.separador }]}>
        {gerada ? (
          v.capa === 'grafica'
            ? <CapaGrafica titulo={titulo} largura={largura ?? w} mudo={mudo} />
            : <CapaLivro titulo={titulo} autor={autor} largura={largura ?? w} mudo={mudo} />
        ) : (
          <Image source={url as any} style={e.capaImagem} contentFit="cover" transition={200}
            onError={() => setFalhou(true)} />
        )}
        {children}
      </View>
    </View>
  );
}

function CapaGrafica({ titulo, largura, mudo }: { titulo: string; largura: number; mudo?: boolean }) {
  const cor = corDaCapa(titulo, 'grafica');
  const [, fonte, linha] = medidaCapa(largura);
  const w = Math.max(largura, 1);
  // Miniatura (a do mini player) nao tem como ler titulo: fica so' a cor.
  const legivel = largura >= 44 && !mudo;
  return (
    <View style={[e.capaGerada, { backgroundColor: cor.fundo, padding: Math.max(6, w * 0.09) }]}>
      <View pointerEvents="none" style={{
        position: 'absolute', width: w * 0.95, height: w * 0.95, borderRadius: w,
        top: -w * 0.28, right: -w * 0.34, backgroundColor: cor.enfeite, opacity: 0.55,
      }} />
      <View pointerEvents="none" style={{
        position: 'absolute', width: w * 0.42, height: w * 0.42, borderRadius: w,
        top: w * 0.42, right: w * 0.12, backgroundColor: '#FFFFFF', opacity: 0.16,
      }} />
      {legivel ? (
        <Text numberOfLines={4} style={[e.capaGraficaTexto, { fontSize: fonte, lineHeight: linha, color: cor.texto }]}>
          {titulo}
        </Text>
      ) : null}
    </View>
  );
}

function CapaLivro({ titulo, autor, largura, mudo }: { titulo: string; autor?: string; largura: number; mudo?: boolean }) {
  const cor = corDaCapa(titulo, 'livro');
  const [, fonte, linha] = medidaCapa(largura);
  const w = Math.max(largura, 1);
  const legivel = largura >= 44 && !mudo;
  const moldura = Math.max(4, w * 0.06);
  return (
    <View style={[e.capaGerada, e.capaLivro, { backgroundColor: cor.fundo, padding: moldura * 2 }]}>
      <View pointerEvents="none" style={{
        position: 'absolute', top: moldura, left: moldura, right: moldura, bottom: moldura,
        borderWidth: 1, borderColor: cor.enfeite, opacity: 0.45, borderRadius: 2,
      }} />
      {legivel ? (
        <>
          <Text numberOfLines={5} style={[e.capaLivroTitulo, {
            fontSize: fonte, lineHeight: linha + 1, color: cor.texto, fontFamily: FONTES.serifItalico,
          }]}>{titulo}</Text>
          {autor && largura >= 86 ? (
            <>
              <View style={[e.capaLivroFio, { backgroundColor: cor.enfeite }]} />
              <Text numberOfLines={2} style={[e.capaLivroAutor, { color: cor.enfeite }]}>{autor}</Text>
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

// ── Estilos ───────────────────────────────────────────────────────────────
const e = StyleSheet.create({
  apagado: { opacity: 0.4 },

  vidroGlifo: { alignItems: 'center', justifyContent: 'center' },
  vidroBotao: {
    alignItems: 'center', justifyContent: 'center',
    shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.12, shadowRadius: 4, elevation: 2,
  },

  botao: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  botaoCheio: { alignSelf: 'stretch' },
  botaoSolto: { alignSelf: 'center' },
  botaoTextoG: { ...tipo.destaque },
  botaoTextoM: { ...tipo.subtitulo, fontWeight: '600' },
  botaoTextoP: { ...tipo.nota, fontWeight: '600' },

  secao: { marginBottom: espaco.secao },
  secaoTitulo: {
    ...tipo.nota, textTransform: 'uppercase',
    paddingHorizontal: espaco.padrao, marginBottom: 6,
  },
  grupo: { borderRadius: raio.cartao, overflow: 'hidden' },
  secaoRodape: { ...tipo.nota, paddingHorizontal: espaco.padrao, marginTop: 6 },

  celula: {
    minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: espaco.medio,
    paddingHorizontal: espaco.padrao, paddingVertical: 11,
  },
  sep: { position: 'absolute', top: 0, right: 0, height: StyleSheet.hairlineWidth },
  quadro: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  iconeSolto: { width: 30, alignItems: 'center' },
  celulaTexto: { flex: 1, minWidth: 0 },
  celulaTitulo: { ...tipo.corpo },
  celulaTituloForte: { fontWeight: '600' },
  celulaCentro: { textAlign: 'center' },
  celulaSub: { ...tipo.subtitulo, marginTop: 2 },
  celulaValor: { ...tipo.corpo, maxWidth: '50%' },

  segmentado: { height: 32 },

  barra: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  barraFilete: { position: 'absolute', left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
  barraLinha: {
    height: ALTURA_BARRA, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: espaco.padrao, gap: espaco.pequeno,
  },
  barraLado: { minWidth: 44, flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno },
  barraLadoDireito: { justifyContent: 'flex-end' },
  barraTitulo: { ...tipo.destaque, flex: 1, textAlign: 'center' },
  barraMeio: { flex: 1 },

  tituloGrandeCaixa: { paddingTop: espaco.micro, paddingBottom: espaco.padrao },
  tituloGrandeSobre: { ...tipo.subtitulo, fontWeight: '600' },
  tituloGrandeLinha: { flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno },
  tituloGrande: { ...tipo.tituloGrande },
  tituloGrandeTexto: { flex: 1, minWidth: 0 },
  tituloGrandeDireita: { flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno },
  tituloGrandeSub: { ...tipo.subtitulo, marginTop: 2 },

  avatarAlvo: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  avatarTexto: { ...tipo.subtitulo, fontWeight: '700', color: '#FFFFFF' },
  avatarTextoGrande: { ...tipo.titulo2, color: '#FFFFFF' },

  capa: {
    borderRadius: raio.capa,
    shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.18, shadowRadius: 6, elevation: 3,
  },
  capaMiolo: {
    flex: 1, borderRadius: raio.capa, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  capaImagem: { width: '100%', height: '100%', backgroundColor: '#FFFFFF' },
  capaGerada: { flex: 1, justifyContent: 'flex-end', overflow: 'hidden' },
  capaGraficaTexto: { fontWeight: '800', letterSpacing: -0.2 },
  capaLivro: { justifyContent: 'center', alignItems: 'center' },
  capaLivroTitulo: { textAlign: 'center' },
  capaLivroFio: { width: 18, height: 1, marginTop: espaco.pequeno, marginBottom: espaco.pequeno, opacity: 0.7 },
  capaLivroAutor: { ...tipo.legenda2, textAlign: 'center', textTransform: 'uppercase', letterSpacing: 1.2 },
});
