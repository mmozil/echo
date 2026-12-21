// Conta — abre pelo avatar no canto do título (Início e Biblioteca).
//
// 21/12/2026 — o dono: «o configurar fica lá no avatar, na parte de cima,
// ver o padrão da Apple». É o desenho da conta do Music e da App Store: uma
// FOLHA por cima do app, com o retrato e o nome em cima, e os ajustes em
// lista agrupada. Era a aba «Ajustes»; nada saiu — conta, voz e sair estão
// aqui, e a Aparência ganhou os três temas para escolher.
//
// Aparência no desenho dos Ajustes do iPhone (Tela e Brilho): miniaturas lado
// a lado com o círculo de marcar embaixo, e «Automático» numa chave.
import { useMemo } from 'react';
import { Alert, Platform, StyleSheet, Switch, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getVoices, logout } from '@/lib/api';
import {
  tipo, espaco, raio, useTema, useVisual, useSistema, paletaDe, visualDe, corDaCapa, FONTES, type Paleta,
} from '@/lib/theme';
import { definirAparencia, usePreferencia, useTemaAtivo, type Tema } from '@/lib/aparencia';
import { useEu } from '@/lib/biblioteca';
import { Toque } from '@/components/Toque';
import {
  Avatar, BarraTopo, BotaoVidro, Celula, Secao, Simbolo, useRolagem, ALTURA_BARRA,
} from '@/components/ios';

const TEMAS: Array<{ tema: Tema; nome: string }> = [
  { tema: 'vidro', nome: 'Vidro' },
  { tema: 'papel', nome: 'Papel' },
  { tema: 'noite', nome: 'Noite' },
];

export default function Conta() {
  const c = useTema();
  const v = useVisual();
  const sis = useSistema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const ins = useSafeAreaInsets();
  const { y, onScroll } = useRolagem();
  const { data: eu } = useEu();
  const qc = useQueryClient();
  const pref = usePreferencia();
  const ativo = useTemaAtivo();
  // A folha do iOS começa abaixo da barra de status: ali não há recuo de cima.
  const topo = Platform.OS === 'ios' ? 0 : ins.top;

  const { data: vozes } = useQuery({ queryKey: ['vozes'], queryFn: getVoices });
  const vozAtual = vozes?.voices.find(x => x.name === vozes.selected);

  function sair() {
    Alert.alert('Sair da conta?', 'Você vai precisar entrar de novo com e-mail e senha.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive',
        onPress: async () => {
          await logout();
          // 🚨 Esquece o que veio da conta que saiu (nome, voz, livros): sem
          //    isto, entrar com outra conta em menos de 5 min mostrava o nome
          //    e a voz da anterior — o cache seguia valendo.
          qc.clear();
          // Fecha a folha e troca o app pelo login (sem nada por baixo).
          if (router.canDismiss()) router.dismiss();
          router.replace('/login');
        } },
    ]);
  }

  const versao = Constants.expoConfig?.version ?? '—';

  return (
    <View style={estilos.tela}>
      <Animated.ScrollView
        contentContainerStyle={[estilos.corpo, { paddingTop: topo + ALTURA_BARRA, paddingBottom: ins.bottom + espaco.secao }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {/* ── Quem está logado ─────────────────────────────────────────── */}
        <View style={estilos.perfil} accessible accessibilityLabel={`Conta: ${eu?.name || 'sem nome'}, ${eu?.email || 'sem e-mail'}`}>
          <Avatar nome={eu?.name} tamanho={84} />
          <Text numberOfLines={1} style={estilos.perfilNome}>{eu?.name || '—'}</Text>
          <Text numberOfLines={1} style={estilos.perfilEmail}>{eu?.email || '—'}</Text>
        </View>

        {/* ── Aparência ────────────────────────────────────────────────── */}
        {/* 🚨 O rodapé diz uma limitação REAL, e quem não sabe acha que é
            defeito: a página do PDF é imagem gerada no servidor, não tela —
            não dá para escurecer sem estragar o livro. */}
        <Secao titulo="Aparência" rodape="Na Noite, a página do PDF continua clara. A visão de Texto escurece.">
          <View style={estilos.temas}>
            {TEMAS.map(t => (
              <Miniatura
                key={t.tema}
                tema={t.tema}
                nome={t.nome}
                marcado={pref === t.tema || (pref === 'auto' && ativo === t.tema)}
                automatico={pref === 'auto'}
                onPress={() => definirAparencia(t.tema)}
              />
            ))}
          </View>
          <Celula
            titulo="Automático"
            subtitulo="Vidro de dia e Noite à noite, acompanhando o iPhone"
            rotulo={`Automático, ${pref === 'auto' ? 'ligado' : 'desligado'}`}
            direita={
              <Switch
                value={pref === 'auto'}
                onValueChange={(lig) => definirAparencia(lig ? 'auto' : ativo)}
                trackColor={{ true: sis.verde, false: c.preench2 }}
                accessibilityLabel="Automático"
              />
            }
          />
        </Secao>

        {/* ── Leitura ──────────────────────────────────────────────────── */}
        <Secao titulo="Leitura" rodape="A voz fica salva na conta — vale também no site.">
          <Celula
            icone="person.wave.2"
            quadro={sis.indigo}
            titulo="Voz da leitura"
            valor={vozAtual?.label ?? (vozes ? '—' : '')}
            carregando={!vozes}
            seta
            rotulo={`Voz da leitura${vozAtual ? `, ${vozAtual.label}` : ''}`}
            onPress={() => router.push('/conta/voz')}
          />
        </Secao>

        {/* ── Sair ─────────────────────────────────────────────────────── */}
        <Secao>
          <Celula titulo="Sair da conta" centro destrutivo rotulo="Sair da conta" dica="Pede confirmação" onPress={sair} />
        </Secao>

        <Text style={estilos.versao}>Discoo {versao}</Text>
      </Animated.ScrollView>

      <BarraTopo
        titulo="Conta"
        sempre
        recuoTopo={topo}
        direita={<BotaoVidro simbolo="checkmark" tom={v.acento} rotulo="Concluído" onPress={() => router.back()} />}
      />
    </View>
  );
}

// Miniatura de um tema: o Início desenhado em pequeno, com as cores DELE.
function Miniatura({ tema, nome, marcado, automatico, onPress }: {
  tema: Tema; nome: string; marcado: boolean; automatico: boolean; onPress: () => void;
}) {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const p = paletaDe(tema);
  const vt = visualDe(tema);
  // O cartão grande da miniatura diz o tema de longe: violeta no Vidro, livro
  // de capa escura no Papel e na Noite.
  const heroi = vt.capa === 'grafica'
    ? { fundo: vt.acento, texto: '#FFFFFF', enfeite: vt.acento2 }
    : corDaCapa('Manso e Humilde', vt.capa);
  const capas = ['O Peso da Glória', 'Conhecendo Deus', 'Notas do culto'].map(t => corDaCapa(t, vt.capa));

  return (
    <Toque
      rotulo={`Tema ${nome}${marcado ? ', em uso' : ''}${automatico && marcado ? ' pelo modo automático' : ''}`}
      papel="radio"
      selecionado={marcado}
      onPress={onPress}
      escala={0.96}
      vibrar
      alvoMinimo={false}
      style={estilos.miniatura}
    >
      <View style={[estilos.tela_, { backgroundColor: p.fundo, borderColor: c.separador }]}>
        <View style={[estilos.traco, { width: '34%', backgroundColor: p.rotulo3, opacity: 0.5 }]} />
        <View style={[estilos.traco, { width: '58%', height: 7, marginTop: 4, backgroundColor: p.rotulo }]} />
        <View style={[estilos.heroi, { backgroundColor: heroi.fundo, borderRadius: vt.raioCartao / 3 }]}>
          <View style={[estilos.heroiPlaca, { backgroundColor: 'rgba(255,255,255,0.25)' }]}>
            <View style={[estilos.heroiPlay, { backgroundColor: heroi.texto }]} />
          </View>
        </View>
        <View style={estilos.capas}>
          {capas.map((k, i) => (
            <View key={i} style={[estilos.capa, { backgroundColor: k.fundo, borderRadius: vt.capa === 'grafica' ? 3 : 1 }]}>
              {vt.capa === 'livro' ? <View style={[estilos.capaFio, { borderColor: k.enfeite }]} /> : null}
            </View>
          ))}
        </View>
        <View style={[estilos.abas, { backgroundColor: p.celula, borderColor: p.separador }]}>
          <View style={[estilos.abaPonto, { backgroundColor: vt.acento }]} />
          <View style={[estilos.abaPonto, { backgroundColor: p.rotulo3 }]} />
        </View>
      </View>
      <Text style={[estilos.miniNome, tema === 'papel' && { fontFamily: FONTES.serif, fontWeight: '400' }]}>{nome}</Text>
      <Simbolo nome={marcado ? 'checkmark.circle.fill' : 'circle'} tamanho={22}
        cor={marcado ? v.acento : c.rotulo3} />
    </Toque>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  corpo: { paddingHorizontal: espaco.padrao },

  perfil: { alignItems: 'center', paddingTop: espaco.pequeno, paddingBottom: espaco.secao },
  perfilNome: { ...tipo.titulo2, color: c.rotulo, marginTop: espaco.medio },
  perfilEmail: { ...tipo.subtitulo, color: c.rotulo2, marginTop: 2 },

  temas: {
    flexDirection: 'row', justifyContent: 'space-between', gap: espaco.medio,
    paddingHorizontal: espaco.padrao, paddingTop: espaco.padrao, paddingBottom: espaco.padrao,
  },
  miniatura: { flex: 1, alignItems: 'center', gap: espaco.pequeno },
  tela_: {
    width: '100%', aspectRatio: 0.56, borderRadius: raio.medio, borderWidth: StyleSheet.hairlineWidth,
    padding: 7, overflow: 'hidden',
  },
  traco: { height: 4, borderRadius: 2 },
  heroi: { height: '30%', marginTop: 7, padding: 4, justifyContent: 'flex-end' },
  heroiPlaca: { height: 12, borderRadius: 6, alignItems: 'flex-end', justifyContent: 'center', paddingRight: 2 },
  heroiPlay: { width: 8, height: 8, borderRadius: 4 },
  capas: { flexDirection: 'row', gap: 4, marginTop: 7 },
  capa: { flex: 1, aspectRatio: 0.7, overflow: 'hidden' },
  capaFio: { position: 'absolute', top: 2, left: 2, right: 2, bottom: 2, borderWidth: StyleSheet.hairlineWidth, opacity: 0.6 },
  abas: {
    position: 'absolute', left: 14, right: 14, bottom: 7, height: 12, borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
  },
  abaPonto: { width: 5, height: 5, borderRadius: 3 },
  miniNome: { ...tipo.nota, fontWeight: '600', color: c.rotulo },

  versao: { ...tipo.nota, color: c.rotulo2, textAlign: 'center', marginTop: -espaco.padrao },
});
