// A Conta abre como FOLHA por cima do app (o avatar do Início e da
// Biblioteca), com pilha própria: «Voz da leitura» entra deslizando por
// dentro da folha, como nos Ajustes do iPhone.
import { Stack } from 'expo-router';
import { useTema } from '@/lib/theme';

export default function LayoutConta() {
  const c = useTema();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: c.fundo },
        animation: 'slide_from_right',
        gestureEnabled: true,
      }}
    />
  );
}
