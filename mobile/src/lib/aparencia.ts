// Aparência escolhida na Conta: Vidro (padrão), Papel, Noite ou Automático.
//
// Vive FORA da árvore do React (como o timer e o trecho no player) e cada tela
// assina com `useSyncExternalStore`: trocar na Conta repinta o app inteiro na
// hora, sem recarregar nada. A escolha fica no aparelho (SecureStore), não na
// conta do servidor — é gosto de quem segura o iPhone.
//
// «Automático» segue o claro/escuro do iPhone: Vidro de dia, Noite à noite.
import { useSyncExternalStore } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type Tema = 'vidro' | 'papel' | 'noite';
export type Preferencia = Tema | 'auto';

const CHAVE = 'echo_aparencia';
const VALIDAS: Preferencia[] = ['vidro', 'papel', 'noite', 'auto'];

let _pref: Preferencia = 'vidro';
const _ouvintes = new Set<() => void>();
const avisar = () => _ouvintes.forEach((f) => { try { f(); } catch {} });
const assinar = (f: () => void) => { _ouvintes.add(f); return () => { _ouvintes.delete(f); }; };

/** Lê a escolha guardada. O layout raiz espera isto antes de pintar a 1ª tela. */
export async function carregarAparencia() {
  try {
    const v = await SecureStore.getItemAsync(CHAVE);
    if (v && (VALIDAS as string[]).includes(v)) _pref = v as Preferencia;
  } catch {}
  aplicarNoSistema();
  avisar();
}

export function definirAparencia(p: Preferencia) {
  if (p === _pref) return;
  _pref = p;
  aplicarNoSistema();
  avisar();
  SecureStore.setItemAsync(CHAVE, p).catch(() => {});
}

// 🚨 O que o iOS desenha SOZINHO — barra de abas, folha de ações, menu,
//    alerta, teclado — segue o claro/escuro da JANELA, não as nossas cores.
//    Sem isto, a Noite com o iPhone no claro abria um menu branco sobre a
//    tela preta. Forçar a janela resolve tudo de uma vez; no «Automático»
//    a janela volta a seguir o sistema.
function aplicarNoSistema() {
  if (Platform.OS === 'web') return;
  try {
    Appearance.setColorScheme(_pref === 'auto' ? null : _pref === 'noite' ? 'dark' : 'light');
  } catch {}
}

export function usePreferencia(): Preferencia {
  return useSyncExternalStore(assinar, () => _pref, () => _pref);
}

/** O tema que está valendo agora (resolve o «Automático»). */
export function useTemaAtivo(): Tema {
  const p = usePreferencia();
  const esquema = useColorScheme();
  if (p !== 'auto') return p;
  return esquema === 'dark' ? 'noite' : 'vidro';
}
