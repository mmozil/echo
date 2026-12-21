// Ajustes — conta, voz e o que mais precisa ter uma casa.
//
// A voz vive na CONTA (`users.voice`), nao no aparelho: por isso o app e a web
// mostram a mesma. Trocar aqui vale nos dois. E' `PUT /api/voices/selected`,
// que ja' existia e so' era alcancavel de dentro do player.
//
// 21/12/2026 — virou ABA, no desenho dos Ajustes do iPhone: lista agrupada,
// titulo grande que rola, e «Sair da conta» numa secao propria. Este e' agora
// o UNICO lugar de sair: a Biblioteca deixou de ter o botao.
import { useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { getMe, getVoices, saveVoice, logout, vozesPorIdioma, type Voz } from '@/lib/api';
import { tipo, espaco, useTema, useSistema, type Paleta } from '@/lib/theme';
import { useEspacoDaBarra } from '@/components/BarraAbas';
import {
  BarraTopo, Celula, Secao, Simbolo, TituloGrande, useRolagem, ALTURA_BARRA,
} from '@/components/ios';

export default function Ajustes() {
  const c = useTema();
  const sis = useSistema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const ins = useSafeAreaInsets();
  const espacoBarra = useEspacoDaBarra();
  const { y, onScroll } = useRolagem();

  const [eu, setEu] = useState<{ name?: string; email?: string } | null>(null);
  const [vozes, setVozes] = useState<Voz[]>([]);
  const [vozAtual, setVozAtual] = useState('');
  const [salvando, setSalvando] = useState('');

  useEffect(() => {
    getMe().then(setEu).catch(() => {});
    getVoices().then(({ voices, selected }) => { setVozes(voices); setVozAtual(selected); }).catch(() => {});
  }, []);

  async function trocarVoz(v: Voz) {
    if (v.name === vozAtual) return;
    const antes = vozAtual;
    setVozAtual(v.name);       // responde na hora; volta atras se falhar
    setSalvando(v.name);
    try {
      await saveVoice(v.name);
    } catch {
      setVozAtual(antes);
      Alert.alert('Não consegui salvar', 'A voz continua a anterior. Tente de novo.');
    } finally {
      setSalvando('');
    }
  }

  function sair() {
    Alert.alert('Sair da conta?', 'Você vai precisar entrar de novo com e-mail e senha.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive',
        onPress: async () => { await logout(); router.replace('/login'); } },
    ]);
  }

  const versao = Constants.expoConfig?.version ?? '—';
  const grupos = vozesPorIdioma(vozes);
  const RODAPE_VOZ = 'Fica salva na conta — vale também no site.';

  return (
    <View style={estilos.tela}>
      <Animated.ScrollView
        contentContainerStyle={[estilos.corpo, { paddingTop: ins.top + ALTURA_BARRA, paddingBottom: espacoBarra }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <TituloGrande>Ajustes</TituloGrande>

        {/* ── Conta ─────────────────────────────────────────────────────── */}
        <Secao titulo="Conta">
          <LinhaConta nome={eu?.name} email={eu?.email} cor={sis.cinza} />
        </Secao>

        {/* ── Voz ───────────────────────────────────────────────────────── */}
        {/* Seis idiomas desde 21/12/2026: uma secao por idioma, o português primeiro. */}
        {!vozes.length ? (
          <Secao titulo="Voz da leitura" rodape={RODAPE_VOZ}>
            <Celula titulo="Carregando as vozes" carregando />
          </Secao>
        ) : grupos.map((g, gi) => (
          <Secao
            key={g.idioma}
            titulo={grupos.length > 1 ? (gi === 0 ? `Voz da leitura · ${g.idioma}` : g.idioma) : 'Voz da leitura'}
            rodape={gi === 0 ? RODAPE_VOZ : undefined}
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

        {/* ── Aparencia ─────────────────────────────────────────────────── */}
        {/* 🚨 O rodape diz uma limitacao REAL, e quem nao sabe acha que e'
            defeito: a pagina do PDF e' imagem gerada no servidor, nao tela —
            nao da' para escurecer sem estragar o livro. */}
        <Secao titulo="Aparência" rodape="No escuro, a página do PDF continua clara. A visão de Texto escurece.">
          <Celula icone="circle.lefthalf.filled" quadro={sis.azul} titulo="Acompanha o sistema" />
        </Secao>

        {/* ── Sair ──────────────────────────────────────────────────────── */}
        <Secao>
          <Celula
            titulo="Sair da conta"
            centro
            destrutivo
            rotulo="Sair da conta"
            dica="Pede confirmação"
            onPress={sair}
          />
        </Secao>

        <Text style={estilos.versao}>Discoo {versao}</Text>
      </Animated.ScrollView>

      <BarraTopo titulo="Ajustes" rolagem={y} />
    </View>
  );
}

// A linha da conta, como a do topo dos Ajustes do iPhone: avatar grande,
// nome em destaque e o e-mail embaixo.
function LinhaConta({ nome, email, cor }: { nome?: string; email?: string; cor: string }) {
  const c = useTema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  return (
    <View style={estilos.conta} accessible accessibilityLabel={`Conta: ${nome || 'sem nome'}, ${email || 'sem e-mail'}`}>
      <Simbolo nome="person.crop.circle.fill" tamanho={56} cor={cor} />
      <View style={estilos.contaTextos}>
        <Text numberOfLines={1} style={estilos.contaNome}>{nome || '—'}</Text>
        <Text numberOfLines={1} style={estilos.contaEmail}>{email || '—'}</Text>
      </View>
    </View>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  corpo: { paddingHorizontal: espaco.padrao },

  conta: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.medio,
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.medio,
  },
  contaTextos: { flex: 1, minWidth: 0 },
  contaNome: { ...tipo.titulo3, color: c.rotulo },
  contaEmail: { ...tipo.subtitulo, color: c.rotulo2, marginTop: 2 },

  versao: { ...tipo.nota, color: c.rotulo2, textAlign: 'center', marginTop: -espaco.padrao },
});
