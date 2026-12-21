// Quanto o conteúdo de uma aba reserva embaixo para não sumir sob a barra de
// abas do iPhone. A barra é a NATIVA (UITabBarController, em Liquid Glass no
// iOS 26) e flutua sobre a tela: a lista precisa rolar até passar dela.
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { espaco } from './theme';

const ALTURA_DAS_ABAS = 62;

export function useEspacoDaBarra(): number {
  const ins = useSafeAreaInsets();
  return ALTURA_DAS_ABAS + Math.max(ins.bottom, espaco.padrao) + espaco.padrao;
}
