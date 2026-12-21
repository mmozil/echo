// As tres areas do app — Biblioteca, Buscar e Ajustes — como ABAS, o desenho
// de navegacao do iPhone. Leitor, IA, fotos e «adicionar» continuam na pilha
// por cima (entram deslizando e voltam com o gesto da borda).
import { Tabs } from 'expo-router';
import { BarraAbas } from '@/components/BarraAbas';
import { useTema } from '@/lib/theme';

export default function LayoutAbas() {
  const c = useTema();
  return (
    <Tabs
      tabBar={(props) => <BarraAbas {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: c.fundo },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Biblioteca' }} />
      <Tabs.Screen name="buscar" options={{ title: 'Buscar' }} />
      <Tabs.Screen name="ajustes" options={{ title: 'Ajustes' }} />
    </Tabs>
  );
}
