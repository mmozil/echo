// Folha que sobe do rodape — a «sheet» do iOS.
//
// Usada pelo player (voz, velocidade, timer), pelo leitor (sumario,
// marcadores, mais opcoes) e pela biblioteca (adicionar).
//
// 🚨 Por que existe: eram `Modal animationType="fade"` com a caixa no meio da
//    tela, sem deslize, com linha abaixo dos 44pt. Aqui a folha SOBE com mola,
//    escurece o fundo junto e FECHA NO ARRASTO para baixo.
//
// 21/12/2026 — o desenho do iOS 26: a folha de altura parcial FLUTUA, com
// margem e canto redondo nos quatro lados; titulo no meio em 17 semibold; o
// «fechar» e' um circulo cinza com ✕; e, com `fundo="agrupado"`, o miolo e' o
// cinza dos Ajustes para receber `Secao`/`Celula`. Antes o titulo era um
// rotulo em versalete cinza e as linhas, texto solto sem icone.
import { useEffect } from 'react';
import { Dimensions, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tipo, espaco, perigo, useTema, useAcento } from '@/lib/theme';
import { useMovimentoReduzido, anima } from '@/lib/movimento';
import { Simbolo, type NomeSimbolo } from './Simbolo';

const { height: SCREEN_H } = Dimensions.get('window');
const MOLA = { damping: 22, stiffness: 180, mass: 0.9 } as const;
const MARGEM = 8;
const RAIO = 36;

export function Folha({ aberta, titulo, aoFechar, children, fundo = 'simples' }: {
  aberta: boolean;
  titulo: string;
  aoFechar: () => void;
  children: React.ReactNode;
  /** `agrupado`: miolo cinza, para listas `Secao`/`Celula` (menus de acao). */
  fundo?: 'simples' | 'agrupado';
}) {
  const c = useTema();
  const ins = useSafeAreaInsets();
  const reduzido = useMovimentoReduzido();
  const y = useSharedValue(SCREEN_H);
  const veu = useSharedValue(0);

  useEffect(() => {
    if (aberta) {
      y.value = anima(0, MOLA, reduzido);
      veu.value = withTiming(1, { duration: 220 });
    } else {
      y.value = withTiming(SCREEN_H, { duration: 180 });
      veu.value = withTiming(0, { duration: 180 });
    }
  }, [aberta, y, veu, reduzido]);

  // 🚨 O arrasto vive SO' no cabecalho (puxador + titulo), nao na folha
  //    inteira: no sumario ele disputaria cada rolagem com o ScrollView.
  const pan = Gesture.Pan()
    .onUpdate((ev) => { y.value = Math.max(0, ev.translationY); })
    .onEnd((ev) => {
      // um flick curto tambem e' «fecha»; exigir distancia faz parecer travado
      if (ev.translationY > 90 || ev.velocityY > 800) runOnJS(aoFechar)();
      else y.value = anima(0, MOLA, reduzido);
    });

  const animFolha = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const animVeu = useAnimatedStyle(() => ({ opacity: veu.value }));
  const corMiolo = fundo === 'agrupado' ? c.fundo : c.folha;

  return (
    <Modal visible={aberta} transparent animationType="none" onRequestClose={aoFechar} statusBarTranslucent>
      <GestureHandlerRootView style={estilos.raiz}>
        <View style={estilos.coluna}>
          <Animated.View style={[StyleSheet.absoluteFill, estilos.veu, animVeu]}>
            <Pressable style={estilos.raiz} onPress={aoFechar}
              accessibilityRole="button" accessibilityLabel="Fechar" />
          </Animated.View>
          <Animated.View
            style={[
              estilos.folha,
              {
                backgroundColor: corMiolo,
                marginBottom: ins.bottom > 0 ? 6 : MARGEM,
                maxHeight: SCREEN_H * 0.82 - ins.top,
                paddingBottom: Math.max(espaco.padrao, ins.bottom - 6),
                shadowColor: c.sombra,
              },
              animFolha,
            ]}
            accessibilityViewIsModal
          >
            <GestureDetector gesture={pan}>
              <View style={estilos.cabecalho}>
                <View style={[estilos.puxador, { backgroundColor: c.seta }]} />
                <View style={estilos.tituloLinha}>
                  <View style={estilos.lado} />
                  <Text numberOfLines={1} style={[estilos.titulo, { color: c.rotulo }]}
                    accessibilityRole="header">
                    {titulo}
                  </Text>
                  {/* 🚨 «Always give people an obvious way to dismiss a modal
                      view.» Arrastar e tocar no fundo funcionam, mas nenhum
                      dos dois APARECE. */}
                  <View style={[estilos.lado, estilos.ladoDireito]}>
                    {/* Alvo de 44, desenho de 30 — o circulo do iOS. */}
                    <Pressable
                      onPress={aoFechar}
                      accessibilityRole="button"
                      accessibilityLabel="Fechar"
                      style={({ pressed }) => [estilos.fecharAlvo, pressed && estilos.fecharTocado]}
                    >
                      <View style={[estilos.circuloDoX, { backgroundColor: c.preench2 }]}>
                        <Simbolo nome="xmark" tamanho={13} cor={c.rotulo2} peso="bold" />
                      </View>
                    </Pressable>
                  </View>
                </View>
              </View>
            </GestureDetector>
            <View style={fundo === 'agrupado' ? estilos.mioloAgrupado : estilos.miolo}>
              {children}
            </View>
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

// Linha simples de folha — listas longas (vozes, capitulos, velocidades).
// Menu de acoes usa `Secao`/`Celula` com `fundo="agrupado"`.
export function LinhaFolha({
  texto, aviso, direita, ativo, onPress, recuo = 0, subtitulo, icone, destrutivo,
}: {
  texto: string;
  aviso?: string;
  direita?: string;
  ativo: boolean;
  onPress: () => void;
  recuo?: number;
  subtitulo?: boolean;
  icone?: NomeSimbolo;
  destrutivo?: boolean;
}) {
  const c = useTema();
  const ac = useAcento();
  const corTexto = destrutivo ? perigo : ativo ? ac : subtitulo ? c.rotulo2 : c.rotulo;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={direita ? `${texto}, página ${direita}` : texto}
      accessibilityState={{ selected: ativo }}
      style={({ pressed }) => [
        estilos.linha, { paddingLeft: espaco.ar + recuo }, pressed && { backgroundColor: c.realce },
      ]}
    >
      <View style={[estilos.filete, { left: espaco.ar + recuo + (icone ? 40 : 0), backgroundColor: c.separador }]} />
      {icone ? (
        <View style={estilos.icone}>
          <Simbolo nome={icone} tamanho={22} cor={destrutivo ? perigo : ac} />
        </View>
      ) : null}
      <View style={estilos.linhaCorpo}>
        <Text
          numberOfLines={2}
          style={[subtitulo ? estilos.linhaTextoSub : estilos.linhaTexto, { color: corTexto },
            ativo && estilos.linhaAtiva]}
        >
          {texto}
        </Text>
        {aviso ? <Text style={[estilos.linhaAviso, { color: c.rotulo2 }]}>{aviso}</Text> : null}
      </View>
      {direita ? (
        <Text style={[estilos.linhaDireita, { color: ativo ? ac : c.rotulo2 }, ativo && estilos.linhaAtiva]}>
          {direita}
        </Text>
      ) : null}
      {ativo && !direita ? <Simbolo nome="checkmark" tamanho={17} cor={ac} peso="semibold" /> : null}
    </Pressable>
  );
}

/** Cabeçalho de grupo dentro de uma folha (ex.: o idioma, na lista de vozes). */
export function GrupoFolha({ texto }: { texto: string }) {
  const c = useTema();
  return (
    <Text style={[estilos.grupo, { color: c.rotulo2 }]} accessibilityRole="header">{texto}</Text>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1 },
  coluna: { flex: 1, justifyContent: 'flex-end' },
  veu: { backgroundColor: 'rgba(0,0,0,0.35)' },
  folha: {
    marginHorizontal: MARGEM,
    borderRadius: RAIO,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.18, shadowRadius: 30, elevation: 16,
  },
  cabecalho: { paddingBottom: espaco.pequeno },
  puxador: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, marginTop: 6 },
  tituloLinha: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: espaco.padrao, paddingTop: espaco.micro, minHeight: 44,
  },
  lado: { width: 44 },
  ladoDireito: { alignItems: 'flex-end' },
  titulo: { ...tipo.destaque, flex: 1, textAlign: 'center' },
  fecharAlvo: { width: 44, height: 44, alignItems: 'flex-end', justifyContent: 'center' },
  circuloDoX: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  fecharTocado: { opacity: 0.6 },
  miolo: { flexShrink: 1 },
  mioloAgrupado: { flexShrink: 1, paddingHorizontal: espaco.padrao, paddingTop: espaco.pequeno },

  // 🚨 52 de altura: a Apple pede 44pt de alvo, e a linha com aviso precisa de folga.
  linha: {
    minHeight: 52, flexDirection: 'row', alignItems: 'center',
    paddingRight: espaco.ar, paddingVertical: 10, gap: espaco.medio,
  },
  filete: { position: 'absolute', top: 0, right: 0, height: StyleSheet.hairlineWidth },
  icone: { width: 28, alignItems: 'center' },
  linhaCorpo: { flex: 1, minWidth: 0 },
  linhaTexto: { ...tipo.corpo },
  linhaTextoSub: { ...tipo.subtitulo },
  linhaAtiva: { fontWeight: '600' },
  linhaAviso: { ...tipo.nota, marginTop: 2 },
  linhaDireita: { ...tipo.subtitulo, fontVariant: ['tabular-nums'] },
  grupo: {
    ...tipo.nota, fontWeight: '600', textTransform: 'uppercase',
    paddingHorizontal: espaco.ar, paddingTop: espaco.ar, paddingBottom: espaco.pequeno,
  },
});
