// Inteligência artificial sobre um livro — /ia/<id>?titulo=&capitulo=&ini=&fim=
//
// Quatro usos, os mesmos da web: Resumo · Perguntar · Quiz · Podcast.
// O escopo é o livro inteiro ou o capítulo que está tocando (faixa de páginas
// «paginas:INÍCIO-FIM», o formato que src/ia.py aceita).
//
// 🚨 Gerar leva de segundos a minutos: o servidor responde «gerando» na hora e
//    trabalha em segundo plano. A tela consulta a cada 3 s — sair e voltar não
//    perde nada, o resultado fica guardado no servidor.
// 🚨 O podcast toca pelo MESMO player do livro. Sair desta tela para o
//    podcast, e o leitor recarrega o livro no ponto em que estava.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { State, usePlaybackState, useProgress } from 'react-native-track-player';
import Svg, { Path } from 'react-native-svg';
import {
  iaStatus, iaLer, iaGerar, iaPerguntar, podcastUrl, authHeaders, coverUrl, fraseDoErro,
  type TipoIa, type ResultadoIa, type PerguntaQuiz, type RespostaIa,
} from '@/lib/api';
import {
  tocarAvulso, tocandoAvulso, pararAvulso, avulsoAtual, avulsoNaFila, play as tpPlay, pause as tpPause, seekTo as tpSeek,
} from '@/lib/player';
import { tipo, espaco, raio, perigo, sucesso, useTema, useAcento, type Paleta } from '@/lib/theme';
import { Toque } from '@/components/Toque';

type Aba = 'resumo' | 'perguntar' | 'quiz' | 'podcast';
const ABAS: Array<{ id: Aba; rotulo: string }> = [
  { id: 'resumo', rotulo: 'Resumo' },
  { id: 'perguntar', rotulo: 'Perguntar' },
  { id: 'quiz', rotulo: 'Quiz' },
  { id: 'podcast', rotulo: 'Podcast' },
];

const NOME_DO_GERAR: Record<TipoIa, string> = {
  resumo: 'Gerar o resumo',
  quiz: 'Gerar o quiz',
  podcast: 'Gerar o podcast',
};

const minutos = (ms?: number) => {
  if (!ms) return '';
  const m = Math.round(ms / 60000);
  return m < 1 ? 'menos de 1 min' : `${m} min`;
};

export default function Ia() {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const { id, titulo, capitulo, ini, fim } = useLocalSearchParams<{
    id: string; titulo?: string; capitulo?: string; ini?: string; fim?: string;
  }>();
  const docId = String(id);
  const temCapitulo = !!capitulo && !!ini && !!fim;

  const [aba, setAba] = useState<Aba>('resumo');
  const [noCapitulo, setNoCapitulo] = useState(false);
  const escopo = noCapitulo && temCapitulo ? `paginas:${ini}-${fim}` : 'livro';

  const { data: status } = useQuery({ queryKey: ['ia-status'], queryFn: iaStatus, staleTime: 60_000 });

  // Sair da tela encerra o podcast: o leitor retoma o livro de onde parou.
  useEffect(() => () => { if (tocandoAvulso()) pararAvulso().catch(() => {}); }, []);

  return (
    <SafeAreaView style={estilos.tela} edges={['top', 'left', 'right']}>
      <View style={estilos.topo}>
        <Toque rotulo="Voltar para o livro" onPress={() => router.back()} style={estilos.voltar}>
          <Svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke={c.ink}
            strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M15 5l-7 7 7 7" />
          </Svg>
        </Toque>
        <View style={estilos.topoCentro}>
          <Text style={estilos.topoTitulo} numberOfLines={1}>Inteligência artificial</Text>
          {titulo ? <Text style={estilos.topoSub} numberOfLines={1}>{titulo}</Text> : null}
        </View>
        <View style={estilos.voltar} />
      </View>

      {status && !status.ligada ? (
        <View style={estilos.desligada}>
          <Text style={estilos.desligadaTitulo}>A IA ainda não está ligada</Text>
          <Text style={estilos.desligadaTexto}>
            Resumo, perguntas, quiz e podcast funcionam assim que a chave da IA for configurada no
            servidor do Echo. A leitura em voz alta não depende dela.
          </Text>
        </View>
      ) : (
        <>
          {temCapitulo ? (
            <View style={estilos.segmentado}>
              {[false, true].map((cap) => (
                <Toque key={String(cap)} rotulo={cap ? `Só o capítulo ${capitulo}` : 'O livro inteiro'}
                  onPress={() => setNoCapitulo(cap)} alvoMinimo={false} escala={0.98}
                  style={[estilos.segmento, noCapitulo === cap && estilos.segmentoAtivo]}>
                  <Text numberOfLines={1} style={[estilos.segmentoTexto, noCapitulo === cap && estilos.segmentoTextoAtivo]}>
                    {cap ? 'Este capítulo' : 'Livro inteiro'}
                  </Text>
                </Toque>
              ))}
            </View>
          ) : null}
          {noCapitulo && temCapitulo ? (
            <Text style={estilos.escopo} numberOfLines={1}>{capitulo} · páginas {ini} a {fim}</Text>
          ) : null}

          <View style={estilos.abas} accessibilityRole="tablist">
            {ABAS.map((a) => (
              <Toque key={a.id} rotulo={a.rotulo} onPress={() => setAba(a.id)} alvoMinimo={false} escala={0.98}
                style={[estilos.aba, aba === a.id && estilos.abaAtiva]}>
                <Text style={[estilos.abaTexto, aba === a.id && estilos.abaTextoAtiva]}>{a.rotulo}</Text>
              </Toque>
            ))}
          </View>

          {aba === 'perguntar' ? (
            <Perguntar key={escopo} docId={docId} escopo={escopo} />
          ) : (
            <Gerado key={`${aba}-${escopo}`} docId={docId} tipoIa={aba} escopo={escopo} tituloLivro={titulo || ''} />
          )}
        </>
      )}
    </SafeAreaView>
  );
}

// ── Resumo · Quiz · Podcast: o mesmo ciclo vazio → gerando → pronto/erro ──
function Gerado({ docId, tipoIa, escopo, tituloLivro }: {
  docId: string; tipoIa: TipoIa; escopo: string; tituloLivro: string;
}) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const qc = useQueryClient();
  const chave = ['ia', docId, tipoIa, escopo];
  const [pedindo, setPedindo] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: chave,
    queryFn: () => iaLer(docId, tipoIa, escopo),
    refetchInterval: (q) => (q.state.data?.status === 'gerando' ? 3000 : false),
  });

  async function gerar(refazer: boolean) {
    setPedindo(true);
    try {
      const r = await iaGerar(docId, tipoIa, escopo, refazer);
      qc.setQueryData(chave, r);
    } catch (e) {
      Alert.alert('A IA não respondeu', fraseDoErro(e));
    } finally {
      setPedindo(false);
    }
  }

  function refazer() {
    Alert.alert('Gerar de novo?', 'O resultado atual é substituído por um novo.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Gerar de novo', onPress: () => gerar(true) },
    ]);
  }

  if (isLoading) return <View style={estilos.centro}><ActivityIndicator color={c.slate} /></View>;
  if (error) {
    return (
      <View style={estilos.centro}>
        <Text style={estilos.aviso}>{fraseDoErro(error)}</Text>
      </View>
    );
  }

  const st = data?.status ?? 'vazio';
  if (st === 'vazio' || st === 'erro') {
    return (
      <View style={estilos.centro}>
        {st === 'erro' ? <Text style={[estilos.aviso, { color: perigo }]}>{data?.erro || 'Não deu certo.'}</Text> : (
          <Text style={estilos.aviso}>
            {tipoIa === 'resumo' ? 'A ideia central e os pontos principais, com as páginas.'
              : tipoIa === 'quiz' ? 'Perguntas de múltipla escolha para fixar o que você ouviu.'
              : 'Duas vozes conversando sobre o livro, como um programa de rádio.'}
          </Text>
        )}
        <Toque rotulo={st === 'erro' ? 'Tentar de novo' : NOME_DO_GERAR[tipoIa]} onPress={() => gerar(st === 'erro')}
          disabled={pedindo} style={estilos.botaoForte}>
          {pedindo ? <ActivityIndicator color="white" />
            : <Text style={estilos.botaoForteTexto}>{st === 'erro' ? 'Tentar de novo' : NOME_DO_GERAR[tipoIa]}</Text>}
        </Toque>
      </View>
    );
  }
  if (st === 'gerando') {
    return (
      <View style={estilos.centro}>
        <ActivityIndicator color={ac} />
        <Text style={estilos.aviso}>
          {tipoIa === 'podcast' ? 'Escrevendo e gravando o podcast. Pode levar alguns minutos.'
            : 'Lendo o livro. Pode levar até um minuto.'}
        </Text>
        <Text style={estilos.avisoPequeno}>Pode sair desta tela: o resultado fica guardado.</Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={estilos.conteudo} showsVerticalScrollIndicator={false}>
      {tipoIa === 'resumo' ? <Markdown texto={data?.texto || ''} /> : null}
      {tipoIa === 'quiz' ? <Quiz perguntas={data?.perguntas || []} /> : null}
      {tipoIa === 'podcast' ? <Podcast docId={docId} escopo={escopo} dados={data!} tituloLivro={tituloLivro} /> : null}
      <Toque rotulo="Gerar de novo" onPress={refazer} disabled={pedindo} style={estilos.botaoLeve} alvoMinimo={false}>
        <Text style={estilos.botaoLeveTexto}>Gerar de novo</Text>
      </Toque>
    </ScrollView>
  );
}

// ── Markdown mínimo: o que o resumo usa (parágrafo, ##, lista, **negrito**) ──
function Markdown({ texto }: { texto: string }) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const linhas = texto.replace(/\r/g, '').split('\n');

  const inline = (t: string, k: string) =>
    t.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
      p.startsWith('**') && p.endsWith('**')
        ? <Text key={`${k}-${i}`} style={{ fontWeight: '700' }}>{p.slice(2, -2)}</Text>
        : p.replace(/(^|\s)\*([^*]+)\*/g, '$1$2'));

  return (
    <View style={{ gap: espaco.pequeno }}>
      {linhas.map((l, i) => {
        const t = l.trim();
        if (!t) return null;
        const h = t.match(/^#{1,4}\s+(.*)$/);
        if (h) return <Text key={i} style={estilos.mdTitulo} accessibilityRole="header">{inline(h[1], `h${i}`)}</Text>;
        const item = t.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
        if (item) {
          const num = t.match(/^(\d+)[.)]/)?.[1];
          return (
            <View key={i} style={estilos.mdItem}>
              <Text style={estilos.mdMarca}>{num ? `${num}.` : '•'}</Text>
              <Text selectable style={estilos.mdTexto}>{inline(item[1], `i${i}`)}</Text>
            </View>
          );
        }
        return <Text key={i} selectable style={estilos.mdTexto}>{inline(t, `p${i}`)}</Text>;
      })}
    </View>
  );
}

// ── Quiz: toca a opção, vê se acertou, a explicação e a página ──
function Quiz({ perguntas }: { perguntas: PerguntaQuiz[] }) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const [respostas, setRespostas] = useState<Record<number, number>>({});
  const feitas = Object.keys(respostas).length;
  const acertos = perguntas.filter((p, i) => respostas[i] === p.correta).length;

  return (
    <View style={{ gap: espaco.ar }}>
      {perguntas.map((p, i) => {
        const r = respostas[i];
        const respondida = r !== undefined;
        return (
          <View key={i} style={{ gap: espaco.pequeno }}>
            <Text style={estilos.quizPergunta}>{i + 1}. {p.pergunta}</Text>
            {p.opcoes.map((o, j) => {
              const certa = j === p.correta;
              const escolhida = r === j;
              return (
                <Toque key={j}
                  rotulo={`${o}${respondida ? (certa ? ', resposta certa' : escolhida ? ', sua escolha, errada' : '') : ''}`}
                  onPress={() => !respondida && setRespostas(prev => ({ ...prev, [i]: j }))}
                  disabled={respondida} alvoMinimo={false} escala={0.98}
                  style={[estilos.opcao,
                    respondida && certa && estilos.opcaoCerta,
                    respondida && escolhida && !certa && estilos.opcaoErrada]}>
                  <Text style={estilos.opcaoTexto}>{o}</Text>
                </Toque>
              );
            })}
            {respondida ? (
              <Text style={estilos.explicacao}>
                {r === p.correta ? 'Certo. ' : 'Não é essa. '}{p.explicacao}{p.pagina ? ` (pág. ${p.pagina})` : ''}
              </Text>
            ) : null}
          </View>
        );
      })}
      {feitas === perguntas.length && perguntas.length ? (
        <Text style={estilos.placar}>Você acertou {acertos} de {perguntas.length}.</Text>
      ) : null}
      {feitas ? (
        <Toque rotulo="Responder de novo" onPress={() => setRespostas({})} style={estilos.botaoLeve} alvoMinimo={false}>
          <Text style={estilos.botaoLeveTexto}>Responder de novo</Text>
        </Toque>
      ) : null}
    </View>
  );
}

// ── Podcast: ouvir (pelo player do app, com tela de bloqueio) + o roteiro ──
function Podcast({ docId, escopo, dados, tituloLivro }: {
  docId: string; escopo: string; dados: ResultadoIa; tituloLivro: string;
}) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const estado = usePlaybackState();
  const progresso = useProgress(1000);
  const url = podcastUrl(docId, escopo);
  // Trocar de aba e voltar remonta esta parte: o podcast que já está no
  // player continua de onde estava, não recomeça.
  const [carregado, setCarregado] = useState(() => avulsoAtual() === url);
  const tocando = carregado && tocandoAvulso() && estado.state === State.Playing;

  async function ouvir() {
    try {
      if (carregado && await avulsoNaFila(url)) {
        if (estado.state === State.Playing) { await tpPause(); return; }
        // Terminou: «Continuar» sobre a faixa no fim não tocaria nada.
        if (estado.state === State.Ended) await tpSeek(0);
        await tpPlay();
        return;
      }
      await tocarAvulso({
        url,
        title: dados.titulo || 'Podcast',
        artist: tituloLivro,
        artwork: coverUrl(docId).uri,
        headers: authHeaders(),
      });
      setCarregado(true);
    } catch (e) {
      Alert.alert('Não consegui tocar', fraseDoErro(e));
    }
  }

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  return (
    <View style={{ gap: espaco.medio }}>
      <Text style={estilos.mdTitulo}>{dados.titulo || 'Podcast'}</Text>
      {dados.duracao_ms ? <Text style={estilos.avisoPequeno}>{minutos(dados.duracao_ms)} · Francisca e Antônio</Text> : null}
      <Toque rotulo={tocando ? 'Pausar o podcast' : 'Ouvir o podcast'} onPress={ouvir} style={estilos.botaoForte}>
        <Text style={estilos.botaoForteTexto}>
          {tocando ? 'Pausar' : carregado ? 'Continuar' : 'Ouvir'}
          {carregado && progresso.duration > 0 ? `  ${fmt(progresso.position)} / ${fmt(progresso.duration)}` : ''}
        </Text>
      </Toque>
      <Text style={estilos.avisoPequeno}>Ao voltar para o livro, a leitura continua de onde parou.</Text>
      <View style={{ gap: espaco.pequeno, marginTop: espaco.pequeno }}>
        {(dados.falas || []).map((f, i) => (
          <Text key={i} selectable style={estilos.mdTexto}>
            <Text style={{ fontWeight: '700' }}>{f.quem === 'A' ? 'Francisca' : 'Antônio'}: </Text>{f.texto}
          </Text>
        ))}
      </View>
    </View>
  );
}

// ── Perguntar: conversa curta sobre o livro, com as páginas da resposta ──
function Perguntar({ docId, escopo }: { docId: string; escopo: string }) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const [pergunta, setPergunta] = useState('');
  const [conversa, setConversa] = useState<Array<{ pergunta: string; erro?: boolean } & Partial<RespostaIa>>>([]);
  const [esperando, setEsperando] = useState(false);
  const rolagem = useRef<ScrollView>(null);

  async function enviar() {
    const p = pergunta.trim();
    if (!p || esperando) return;
    const historico = conversa
      .filter(x => x.resposta && !x.erro)   // aviso de erro não é contexto do livro
      .slice(-4)
      .map(x => ({ pergunta: x.pergunta, resposta: x.resposta! }));
    setConversa(prev => [...prev, { pergunta: p }]);
    setPergunta('');
    setEsperando(true);
    try {
      const r = await iaPerguntar(docId, p, escopo, historico);
      setConversa(prev => prev.map((x, i) => (i === prev.length - 1 ? { ...x, ...r } : x)));
    } catch (e) {
      setConversa(prev => prev.map((x, i) => (i === prev.length - 1 ? { ...x, resposta: `⚠︎ ${fraseDoErro(e)}`, paginas: [], erro: true } : x)));
    } finally {
      setEsperando(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}>
      <ScrollView ref={rolagem} contentContainerStyle={estilos.conteudo}
        onContentSizeChange={() => rolagem.current?.scrollToEnd({ animated: true })}>
        {!conversa.length ? (
          <Text style={estilos.aviso}>
            Pergunte qualquer coisa sobre o livro. A resposta vem do texto, com as páginas de onde saiu.
          </Text>
        ) : null}
        {conversa.map((x, i) => (
          <View key={i} style={{ gap: espaco.pequeno }}>
            <View style={estilos.balaoEu}><Text style={estilos.balaoEuTexto}>{x.pergunta}</Text></View>
            {x.resposta ? (
              <View style={estilos.balaoIa}>
                <Markdown texto={x.resposta} />
                {x.paginas?.length ? (
                  <Text style={estilos.avisoPequeno}>
                    {x.paginas.length === 1 ? 'Página' : 'Páginas'} {x.paginas.join(', ')}
                  </Text>
                ) : x.no_livro === false ? (
                  <Text style={estilos.avisoPequeno}>Isso não está no livro.</Text>
                ) : null}
              </View>
            ) : (
              <View style={estilos.balaoIa}><ActivityIndicator color={c.slate} /></View>
            )}
          </View>
        ))}
      </ScrollView>
      <View style={estilos.entrada}>
        <TextInput
          value={pergunta}
          onChangeText={setPergunta}
          placeholder="Sua pergunta"
          placeholderTextColor={c.mist}
          multiline
          style={estilos.campo}
          accessibilityLabel="Sua pergunta sobre o livro"
        />
        <Toque rotulo="Enviar a pergunta" onPress={enviar} disabled={!pergunta.trim() || esperando}
          style={[estilos.enviar, (!pergunta.trim() || esperando) && { opacity: 0.4 }]}>
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="white"
            strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M12 19V5M5 12l7-7 7 7" />
          </Svg>
        </Toque>
      </View>
    </KeyboardAvoidingView>
  );
}

const criarEstilos = (c: Paleta, ac: string) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.snow },
  topo: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno,
    paddingHorizontal: espaco.pequeno, paddingVertical: espaco.micro,
  },
  voltar: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  topoCentro: { flex: 1, minWidth: 0, alignItems: 'center' },
  topoTitulo: { ...tipo.destaque, color: c.ink },
  topoSub: { ...tipo.legenda, color: c.slate, marginTop: 1 },

  desligada: { margin: espaco.padrao, padding: espaco.padrao, borderRadius: raio.medio, backgroundColor: c.white, gap: espaco.pequeno },
  desligadaTitulo: { ...tipo.destaque, color: c.ink },
  desligadaTexto: { ...tipo.subtitulo, color: c.slate },

  segmentado: {
    flexDirection: 'row', marginHorizontal: espaco.padrao, marginBottom: espaco.pequeno,
    backgroundColor: c.cloud, borderRadius: raio.pequeno, padding: 2, gap: 2,
  },
  segmento: { flex: 1, minHeight: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentoAtivo: {
    backgroundColor: c.white,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 2,
  },
  segmentoTexto: { ...tipo.subtitulo, fontWeight: '600', color: c.slate },
  segmentoTextoAtivo: { color: c.ink },
  escopo: { ...tipo.legenda, color: c.slate, textAlign: 'center', marginBottom: espaco.pequeno, paddingHorizontal: espaco.padrao },

  abas: {
    flexDirection: 'row', marginHorizontal: espaco.padrao, borderBottomWidth: 1, borderBottomColor: c.border,
  },
  aba: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  abaAtiva: { borderBottomColor: ac },
  abaTexto: { ...tipo.subtitulo, color: c.slate },
  abaTextoAtiva: { color: c.ink, fontWeight: '600' },

  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: espaco.secao, gap: espaco.padrao },
  aviso: { ...tipo.chamada, color: c.slate, textAlign: 'center' },
  avisoPequeno: { ...tipo.nota, color: c.slate },
  conteudo: { padding: espaco.padrao, paddingBottom: espaco.heroi, gap: espaco.padrao },

  botaoForte: {
    minHeight: 48, paddingHorizontal: espaco.ar, borderRadius: raio.medio, backgroundColor: ac,
    alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch',
  },
  botaoForteTexto: { ...tipo.destaque, color: 'white' },
  botaoLeve: { alignSelf: 'center', minHeight: 44, paddingHorizontal: espaco.padrao, justifyContent: 'center' },
  botaoLeveTexto: { ...tipo.subtitulo, color: c.slate, textDecorationLine: 'underline' },

  mdTitulo: { ...tipo.titulo3, color: c.ink, marginTop: espaco.pequeno },
  mdTexto: { ...tipo.chamada, color: c.charcoal, flex: 1 },
  mdItem: { flexDirection: 'row', gap: espaco.pequeno },
  mdMarca: { ...tipo.chamada, color: c.slate, minWidth: 16 },

  quizPergunta: { ...tipo.destaque, color: c.ink },
  opcao: {
    minHeight: 44, paddingHorizontal: espaco.padrao, paddingVertical: espaco.medio,
    borderRadius: raio.pequeno, borderWidth: 1, borderColor: c.border, backgroundColor: c.white, justifyContent: 'center',
  },
  opcaoCerta: { borderColor: sucesso, backgroundColor: 'rgba(48,164,108,0.12)' },
  opcaoErrada: { borderColor: perigo, backgroundColor: 'rgba(229,72,77,0.10)' },
  opcaoTexto: { ...tipo.chamada, color: c.ink },
  explicacao: { ...tipo.nota, color: c.slate },
  placar: { ...tipo.destaque, color: c.ink, textAlign: 'center' },

  balaoEu: { alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: ac, borderRadius: raio.medio, paddingHorizontal: espaco.medio, paddingVertical: espaco.pequeno },
  balaoEuTexto: { ...tipo.chamada, color: 'white' },
  balaoIa: { alignSelf: 'stretch', backgroundColor: c.white, borderRadius: raio.medio, padding: espaco.medio, gap: espaco.pequeno },

  entrada: {
    flexDirection: 'row', alignItems: 'flex-end', gap: espaco.pequeno,
    paddingHorizontal: espaco.padrao, paddingTop: espaco.pequeno, paddingBottom: espaco.ar,
    borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.snow,
  },
  campo: {
    flex: 1, ...tipo.chamada, color: c.ink, maxHeight: 120, minHeight: 44,
    backgroundColor: c.white, borderRadius: raio.medio, borderWidth: 1, borderColor: c.border,
    paddingHorizontal: espaco.medio, paddingTop: espaco.medio, paddingBottom: espaco.medio,
  },
  enviar: { width: 44, height: 44, borderRadius: 22, backgroundColor: ac, alignItems: 'center', justifyContent: 'center' },
});
