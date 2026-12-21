// As áreas do app como ABAS — e agora a barra de abas é a do PRÓPRIO iPhone
// (UITabBarController): no iOS 26 ela vem em Liquid Glass, encolhe quando a
// lista rola e põe a busca num círculo à parte, como no Music, no Podcasts e
// no Livros. 21/12/2026: a barra desenhada à mão saiu («melhore essa parte do
// menu», disse o dono) e «Ajustes» deixou de ser aba — virou o avatar no
// canto do título, que é onde a Apple põe a conta.
//
// Leitor, IA, fotos, «adicionar» e a Conta continuam na pilha por cima.
//
// A entrada no app também mora aqui: sem token, vai para o login antes de
// qualquer aba pedir a lista (antes cada tela fazia a própria checagem).
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router } from 'expo-router';
import { NativeTabs, Icon, Label } from 'expo-router/unstable-native-tabs';
import { initAuthToken } from '@/lib/api';
import { useTema, useVisual } from '@/lib/theme';

export default function LayoutAbas() {
  const c = useTema();
  const v = useVisual();
  const [autenticado, setAutenticado] = useState(false);

  useEffect(() => {
    let morto = false;
    const falhou = () => { if (!morto) router.replace('/login'); };
    const ok = () => { if (!morto) setAutenticado(true); };
    const t = setTimeout(falhou, 2000);
    initAuthToken()
      .then((tk) => { clearTimeout(t); tk ? ok() : falhou(); })
      .catch(() => { clearTimeout(t); falhou(); });
    return () => { morto = true; clearTimeout(t); };
  }, []);

  if (!autenticado) {
    return (
      <View style={{ flex: 1, backgroundColor: c.fundo, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={c.rotulo3} />
      </View>
    );
  }

  return (
    <NativeTabs tintColor={v.acento} minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="index">
        <Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <Label>Início</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="biblioteca">
        <Icon sf={{ default: 'books.vertical', selected: 'books.vertical.fill' }} />
        <Label>Biblioteca</Label>
      </NativeTabs.Trigger>
      {/* `role="search"`: no iOS 26 a busca sai da cápsula e vira o círculo
          de lupa à direita — o «search tab» da Apple. */}
      <NativeTabs.Trigger name="buscar" role="search">
        <Icon sf="magnifyingglass" />
        <Label>Buscar</Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
