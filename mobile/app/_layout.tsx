import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import {
  useFonts, Newsreader_400Regular, Newsreader_400Regular_Italic, Newsreader_500Medium, Newsreader_500Medium_Italic,
} from '@expo-google-fonts/newsreader';
import { useTema, useVisual } from '@/lib/theme';
import { carregarAparencia } from '@/lib/aparencia';
import { initAuthToken } from '@/lib/api';

// 🚨 A 1ª tela só aparece depois de saber o TEMA escolhido: sem isso o app
//    abria no Vidro e, meio segundo depois, virava Noite — um lampejo claro
//    toda vez que se abre o app à noite.
SplashScreen.preventAutoHideAsync().catch(() => {});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
  },
});

export default function RootLayout() {
  // Carrega o token para a memoria logo no boot: capa, pagina e audio mandam
  // esse Bearer por header (no mobile nao ha cookie de sessao).
  useEffect(() => { initAuthToken().catch(() => {}); }, []);

  // A serifa do tema Papel (títulos e texto do leitor). Falhar não trava: a
  // fonte que não carregou cai na do sistema.
  const [fontes, erroFontes] = useFonts({
    Newsreader_400Regular, Newsreader_400Regular_Italic, Newsreader_500Medium, Newsreader_500Medium_Italic,
  });
  const [temaPronto, setTemaPronto] = useState(false);
  useEffect(() => { carregarAparencia().finally(() => setTemaPronto(true)); }, []);
  const pronto = (fontes || !!erroFontes) && temaPronto;
  useEffect(() => { if (pronto) SplashScreen.hideAsync().catch(() => {}); }, [pronto]);

  const c = useTema();
  const escuro = useVisual().escuro;

  if (!pronto) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        {/* 🚨 Estava `style="dark"` fixo: letra escura sobre fundo preto e' letra
            invisivel. A barra de estado acompanha o tema, nao o contrario. */}
        <StatusBar style={escuro ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerShown: false,
            // 🚨 Estava `colors.snow`, a paleta CLARA, fixa. Era o chao de TODA
            //    tela: no modo escuro ficava branco por baixo, e cada troca de
            //    tela dava um lampejo branco.
            contentStyle: { backgroundColor: c.fundo },
            animation: 'slide_from_right',
            // O gesto de arrastar da borda para voltar — «voltar» foi
            // exatamente a queixa do dono.
            gestureEnabled: true,
            fullScreenGestureEnabled: true,
          }}
        >
          {/* A Conta abre como FOLHA por cima (o avatar), como no Music. */}
          <Stack.Screen name="conta" options={{ presentation: 'modal', animation: 'default' }} />
        </Stack>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
