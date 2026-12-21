// Voz da leitura — dentro da Conta, como uma tela de Ajustes do iPhone.
//
// A voz vive na CONTA (`users.voice`), não no aparelho: por isso o app e a web
// mostram a mesma. Trocar aqui vale nos dois (`PUT /api/voices/selected`).
// Era a seção de vozes da aba «Ajustes»; mudou de casa sem perder nada — seis
// idiomas, uma seção por idioma, o português primeiro.
import { useMemo, useState } from 'react';
import { Alert, Platform, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getVoices, saveVoice, vozesPorIdioma, type Voz } from '@/lib/api';
import { espaco, useTema, type Paleta } from '@/lib/theme';
import { BarraTopo, BotaoVidro, Celula, Secao, TituloGrande, useRolagem, ALTURA_BARRA } from '@/components/ios';

export default function VozDaLeitura() {
  const c = useTema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const ins = useSafeAreaInsets();
  const { y, onScroll } = useRolagem();
  const qc = useQueryClient();
  const topo = Platform.OS === 'ios' ? 0 : ins.top;

  const { data } = useQuery({ queryKey: ['vozes'], queryFn: getVoices });
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [salvando, setSalvando] = useState('');
  const vozAtual = escolhida ?? data?.selected ?? '';

  async function trocarVoz(v: Voz) {
    if (v.name === vozAtual) return;
    const antes = vozAtual;
    setEscolhida(v.name);       // responde na hora; volta atrás se falhar
    setSalvando(v.name);
    try {
      await saveVoice(v.name);
      qc.setQueryData(['vozes'], (d: any) => (d ? { ...d, selected: v.name } : d));
    } catch {
      setEscolhida(antes);
      Alert.alert('Não consegui salvar', 'A voz continua a anterior. Tente de novo.');
    } finally {
      setSalvando('');
    }
  }

  const grupos = vozesPorIdioma(data?.voices ?? []);
  const RODAPE = 'Fica salva na conta — vale também no site.';

  return (
    <View style={estilos.tela}>
      <Animated.ScrollView
        contentContainerStyle={[estilos.corpo, { paddingTop: topo + ALTURA_BARRA, paddingBottom: ins.bottom + espaco.secao }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <TituloGrande>Voz da leitura</TituloGrande>

        {!data ? (
          <Secao rodape={RODAPE}>
            <Celula titulo="Carregando as vozes" carregando />
          </Secao>
        ) : grupos.map((g, gi) => (
          <Secao
            key={g.idioma}
            titulo={grupos.length > 1 ? g.idioma : undefined}
            rodape={gi === 0 ? RODAPE : undefined}
          >
            {g.vozes.map(v => {
              const ativa = v.name === vozAtual;
              return (
                <Celula
                  key={v.name}
                  titulo={v.label}
                  subtitulo={v.aviso}
                  marcado={ativa}
                  carregando={salvando === v.name}
                  rotulo={`Voz ${v.label}${ativa ? ', em uso' : ''}`}
                  onPress={() => trocarVoz(v)}
                />
              );
            })}
          </Secao>
        ))}
      </Animated.ScrollView>

      <BarraTopo
        titulo="Voz da leitura"
        rolagem={y}
        recuoTopo={topo}
        esquerda={<BotaoVidro simbolo="chevron.left" rotulo="Voltar" dica="Para a Conta" onPress={() => router.back()} />}
      />
    </View>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  corpo: { paddingHorizontal: espaco.padrao },
});
