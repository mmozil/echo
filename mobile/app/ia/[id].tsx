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
//
// 21/12/2026 — desenho do iOS: as abas sublinhadas (padrão da web) viraram o
// controle segmentado NATIVO; o escopo é um segundo segmentado, como a barra
// de escopo da busca do iOS; os «links» sublinhados viraram botões em
// cápsula; e o quiz é uma lista agrupada com o ✓ verde e o ✕ vermelho do
// sistema no lugar das caixas de borda colorida.
//
// 21/12/2026 — os três temas (Vidro, Papel, Noite): cartões no raio do tema,
// com sombra curta nos claros; o acento do tema nos estados vazios e no
// balão da pessoa; e, no Papel, os títulos em serifa (Newsreader).
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { State, usePlaybackState, useProgress } from 'react-native-track-player';
import {
  iaStatus, iaLer, iaGerar, iaPerguntar, podcastUrl, authHeaders, coverUrl, fraseDoErro,
  type TipoIa, type ResultadoIa, type PerguntaQuiz, type RespostaIa,
} from '@/lib/api';
import {
  tocarAvulso, tocandoAvulso, pararAvulso, avulsoAtual, avulsoNaFila, play as tpPlay, pause as tpPause, seekTo as tpSeek,
} from '@/lib/player';
import {
  tipo, espaco, raio, perigo, useTema, useAcento, useSistema, useVisual, estiloTitulo, acentoSuave,
  type Paleta, type Visual,
} from '@/lib/theme';
import { Toque } from '@/components/Toque';
import { BotaoVidro, Botao, Segmentado, Secao, Celula, Simbolo, type NomeSimbolo } from '@/components/ios';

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

// O símbolo que abre o estado vazio de cada uso — diz o que vai nascer ali.
const SIMBOLO_DO_TIPO: Record<TipoIa, NomeSimbolo> = {
  resumo: 'doc.text',
  quiz: 'checklist',
  podcast: 'headphones',
};

const minutos = (ms?: number) => {
  if (!ms) return '';
  const m = Math.round(ms / 60000);
  return m < 1 ? 'menos de 1 min' : `${m} min`;
};

export default function Ia() {
  const c = useTema();
  const ac = useAcento();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, ac, v), [c, ac, v]);
  const ins = useSafeAreaInsets();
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
    <View style={[estilos.tela, { paddingTop: ins.top }]}>
      {/* Barra no desenho do iOS 26: voltar em vidro, título no meio. Os
          dois lados com a mesma largura, para o título ficar no centro. */}
      <View style={estilos.topo}>
        <View style={estilos.topoLado}>
          <BotaoVidro simbolo="chevron.left" rotulo="Voltar para o livro" onPress={() => router.back()} />
        </View>
        <View style={estilos.topoCentro}>
          <Text style={estilos.topoTitulo} numberOfLines={1} accessibilityRole="header">Inteligência artificial</Text>
          {titulo ? <Text style={estilos.topoSub} numberOfLines={1}>{titulo}</Text> : null}
        </View>
        <View style={estilos.topoLado} />
      </View>

      {status && !status.ligada ? (
        <View style={estilos.desligada}>
          <View style={[estilos.vazioIcone, estilos.vazioIconeNeutro]}>
            <Simbolo nome="sparkles" tamanho={28} cor={c.rotulo2} />
          </View>
          <Text style={estilos.desligadaTitulo}>A IA ainda não está ligada</Text>
          <Text style={estilos.desligadaTexto}>
            Resumo, perguntas, quiz e podcast funcionam assim que a chave da IA for configurada no
            servidor do Echo. A leitura em voz alta não depende dela.
          </Text>
        </View>
      ) : (
        <>
          <View style={estilos.controles}>
            <Segmentado
              valores={ABAS.map(a => a.rotulo)}
              indice={Math.max(0, ABAS.findIndex(a => a.id === aba))}
              aoMudar={(i) => setAba(ABAS[i].id)}
            />
            {/* Escopo: a «barra de escopo» do iOS — um segundo segmentado,
                logo abaixo do que ele filtra. */}
            {temCapitulo ? (
              <Segmentado
                valores={['Livro inteiro', 'Este capítulo']}
                indice={noCapitulo ? 1 : 0}
                aoMudar={(i) => setNoCapitulo(i === 1)}
              />
            ) : null}
            {noCapitulo && temCapitulo ? (
              <Text style={estilos.escopo} numberOfLines={1}>{capitulo} · páginas {ini} a {fim}</Text>
            ) : null}
          </View>

          {aba === 'perguntar' ? (
            <Perguntar key={escopo} docId={docId} escopo={escopo} />
          ) : (
            <Gerado key={`${aba}-${escopo}`} docId={docId} tipoIa={aba} escopo={escopo} tituloLivro={titulo || ''} />
          )}
        </>
      )}
    </View>
  );
}

// ── Resumo · Quiz · Podcast: o mesmo ciclo vazio → gerando → pronto/erro ──
function Gerado({ docId, tipoIa, escopo, tituloLivro }: {
  docId: string; tipoIa: TipoIa; escopo: string; tituloLivro: string;
}) {
  const c = useTema();
  const ac = useAcento();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, ac, v), [c, ac, v]);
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

  if (isLoading) return <View style={estilos.centro}><ActivityIndicator color={c.rotulo3} /></View>;
  if (error) {
    return (
      <View style={estilos.centro}>
        <View style={[estilos.vazioIcone, estilos.vazioIconeNeutro]}>
          <Simbolo nome="exclamationmark.triangle.fill" tamanho={30} cor={c.rotulo2} />
        </View>
        <Text style={estilos.aviso}>{fraseDoErro(error)}</Text>
      </View>
    );
  }

  const st = data?.status ?? 'vazio';
  if (st === 'vazio' || st === 'erro') {
    return (
      <View style={estilos.centro}>
        {/* O símbolo do que vai nascer ali, no círculo tingido do acento —
            o estado vazio do iOS. No erro, o vermelho do sistema. */}
        <View style={[estilos.vazioIcone, st === 'erro' && estilos.vazioIconeErro]}>
          <Simbolo nome={st === 'erro' ? 'exclamationmark.triangle.fill' : SIMBOLO_DO_TIPO[tipoIa]}
            tamanho={30} cor={st === 'erro' ? perigo : ac} />
        </View>
        {st === 'erro' ? <Text style={[estilos.aviso, { color: perigo }]}>{data?.erro || 'Não deu certo.'}</Text> : (
          <Text style={estilos.aviso}>
            {tipoIa === 'resumo' ? 'A ideia central e os pontos principais, com as páginas.'
              : tipoIa === 'quiz' ? 'Perguntas de múltipla escolha para fixar o que você ouviu.'
              : 'Duas vozes conversando sobre o livro, como um programa de rádio.'}
          </Text>
        )}
        <Botao
          titulo={st === 'erro' ? 'Tentar de novo' : NOME_DO_GERAR[tipoIa]}
          icone={st === 'erro' ? 'arrow.clockwise' : 'sparkles'}
          onPress={() => gerar(st === 'erro')}
          carregando={pedindo}
          cheio
        />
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
      {tipoIa === 'resumo' ? (
        <View style={estilos.cartao}><Markdown texto={data?.texto || ''} /></View>
      ) : null}
      {tipoIa === 'quiz' ? <Quiz perguntas={data?.perguntas || []} /> : null}
      {tipoIa === 'podcast' ? <Podcast docId={docId} escopo={escopo} dados={data!} tituloLivro={tituloLivro} /> : null}
      <Botao titulo="Gerar de novo" variante="cinza" tamanho="medio" icone="arrow.clockwise"
        onPress={refazer} desabilitado={pedindo} />
    </ScrollView>
  );
}

// ── Markdown mínimo: o que o resumo usa (parágrafo, ##, lista, **negrito**) ──
function Markdown({ texto }: { texto: string }) {
  const c = useTema();
  const ac = useAcento();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, ac, v), [c, ac, v]);
  const linhas = texto.replace(/\r/g, '').split('\n');

  const inline = (t: string, k: string) =>
    t.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
      p.startsWith('**') && p.endsWith('**')
        ? <Text key={`${k}-${i}`} style={estilos.negrito}>{p.slice(2, -2)}</Text>
        : p.replace(/(^|\s)\*([^*]+)\*/g, '$1$2'));

  return (
    <View style={estilos.md}>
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
// Cada pergunta é um grupo da lista do iOS; respondida, a certa ganha o ✓
// verde e a escolhida errada o ✕ vermelho — e a explicação vira o rodapé.
function Quiz({ perguntas }: { perguntas: PerguntaQuiz[] }) {
  const c = useTema();
  const ac = useAcento();
  const sis = useSistema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, ac, v), [c, ac, v]);
  const [respostas, setRespostas] = useState<Record<number, number>>({});
  const feitas = Object.keys(respostas).length;
  const acertos = perguntas.filter((p, i) => respostas[i] === p.correta).length;

  return (
    <View>
      {perguntas.map((p, i) => {
        const r = respostas[i];
        const respondida = r !== undefined;
        return (
          <View key={i}>
            <Text style={estilos.quizPergunta}>{i + 1}. {p.pergunta}</Text>
            <Secao
              estilo={estilos.quizGrupo}
              rodape={respondida
                ? `${r === p.correta ? 'Certo. ' : 'Não é essa. '}${p.explicacao}${p.pagina ? ` (pág. ${p.pagina})` : ''}`
                : undefined}
            >
              {p.opcoes.map((o, j) => {
                const certa = j === p.correta;
                const escolhida = r === j;
                return (
                  <Celula
                    key={j}
                    titulo={o}
                    linhasTitulo={4}
                    rotulo={`${o}${respondida ? (certa ? ', resposta certa' : escolhida ? ', sua escolha, errada' : '') : ''}`}
                    onPress={() => !respondida && setRespostas(prev => ({ ...prev, [i]: j }))}
                    direita={
                      respondida && certa ? <Simbolo nome="checkmark.circle.fill" tamanho={22} cor={sis.verde} />
                        : respondida && escolhida ? <Simbolo nome="xmark.circle.fill" tamanho={22} cor={sis.vermelho} />
                        : !respondida ? <Simbolo nome="circle" tamanho={22} cor={c.seta} />
                        : null
                    }
                  />
                );
              })}
            </Secao>
          </View>
        );
      })}
      {feitas === perguntas.length && perguntas.length ? (
        <Text style={estilos.placar}>Você acertou {acertos} de {perguntas.length}.</Text>
      ) : null}
      {feitas ? (
        <Botao titulo="Responder de novo" variante="tingido" tamanho="medio" icone="arrow.clockwise"
          onPress={() => setRespostas({})} estilo={estilos.quizRefazer} />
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
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, ac, v), [c, ac, v]);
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
    <View style={estilos.podcast}>
      <View style={estilos.cartao}>
        <View style={estilos.podcastCabeca}>
          <View style={[estilos.podcastIcone, { backgroundColor: ac }]}>
            <Simbolo nome="headphones" tamanho={22} cor={v.sobreAcento} peso="semibold" />
          </View>
          <View style={estilos.podcastTextos}>
            <Text style={estilos.podcastTitulo} numberOfLines={3}>{dados.titulo || 'Podcast'}</Text>
            {dados.duracao_ms ? (
              <Text style={estilos.avisoPequeno}>{minutos(dados.duracao_ms)} · Francisca e Antônio</Text>
            ) : null}
          </View>
        </View>
        <Botao
          titulo={`${tocando ? 'Pausar' : carregado ? 'Continuar' : 'Ouvir'}${carregado && progresso.duration > 0 ? `  ${fmt(progresso.position)} / ${fmt(progresso.duration)}` : ''}`}
          rotulo={tocando ? 'Pausar o podcast' : 'Ouvir o podcast'}
          icone={tocando ? 'pause.fill' : 'play.fill'}
          onPress={ouvir}
          cheio
        />
        <Text style={estilos.avisoPequeno}>Ao voltar para o livro, a leitura continua de onde parou.</Text>
      </View>
      <View style={estilos.cartao}>
        {(dados.falas || []).map((f, i) => (
          <Text key={i} selectable style={estilos.mdTexto}>
            <Text style={estilos.negrito}>{f.quem === 'A' ? 'Francisca' : 'Antônio'}: </Text>{f.texto}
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
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, ac, v), [c, ac, v]);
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

  const podeEnviar = !!pergunta.trim() && !esperando;

  return (
    <KeyboardAvoidingView style={estilos.preenche} behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}>
      <ScrollView ref={rolagem} contentContainerStyle={estilos.conteudo}
        onContentSizeChange={() => rolagem.current?.scrollToEnd({ animated: true })}>
        {!conversa.length ? (
          <View style={estilos.perguntarVazio}>
            <View style={estilos.vazioIcone}>
              <Simbolo nome="questionmark.bubble" tamanho={30} cor={ac} />
            </View>
            <Text style={estilos.aviso}>
              Pergunte qualquer coisa sobre o livro. A resposta vem do texto, com as páginas de onde saiu.
            </Text>
          </View>
        ) : null}
        {conversa.map((x, i) => (
          <View key={i} style={estilos.troca}>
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
              <View style={estilos.balaoIa}><ActivityIndicator color={c.rotulo3} /></View>
            )}
          </View>
        ))}
      </ScrollView>
      {/* Campo no desenho do iMessage: cápsula cinza, e a seta de enviar no
          círculo do acento, apagada enquanto não há o que mandar. */}
      <View style={estilos.entrada}>
        <TextInput
          value={pergunta}
          onChangeText={setPergunta}
          placeholder="Sua pergunta"
          placeholderTextColor={c.rotulo3}
          multiline
          style={estilos.campo}
          accessibilityLabel="Sua pergunta sobre o livro"
        />
        <Toque rotulo="Enviar a pergunta" onPress={enviar} disabled={!podeEnviar} escala={0.88} vibrar
          style={estilos.enviar}>
          <Simbolo nome="arrow.up.circle.fill" tamanho={32} cor={podeEnviar ? ac : c.rotulo3} />
        </Toque>
      </View>
    </KeyboardAvoidingView>
  );
}

// Sombra curta dos cartões nos temas claros; na Noite o cartão já se separa
// do fundo pelo tom, e sombra sobre preto não aparece.
const sombraDoCartao = (c: Paleta, v: Visual) => (v.escuro ? {} : {
  shadowColor: c.sombra, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 1,
});

const criarEstilos = (c: Paleta, ac: string, v: Visual) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  preenche: { flex: 1 },
  topo: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno,
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.micro,
  },
  topoLado: { width: 44 },
  topoCentro: { flex: 1, minWidth: 0, alignItems: 'center' },
  // No Papel, os títulos em serifa (sem `fontWeight` junto: ver estiloTitulo).
  topoTitulo: { ...tipo.destaque, ...estiloTitulo(v), color: c.rotulo },
  topoSub: { ...tipo.legenda, color: c.rotulo2, marginTop: 1 },

  desligada: {
    margin: espaco.padrao, padding: espaco.ar, borderRadius: v.raioCartao,
    backgroundColor: c.celula, gap: espaco.pequeno, alignItems: 'center', ...sombraDoCartao(c, v),
  },
  desligadaTitulo: { ...tipo.titulo3, ...estiloTitulo(v), color: c.rotulo, textAlign: 'center' },
  desligadaTexto: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center' },

  controles: { paddingHorizontal: espaco.padrao, paddingTop: espaco.pequeno, paddingBottom: espaco.medio, gap: espaco.pequeno },
  escopo: { ...tipo.nota, color: c.rotulo2, textAlign: 'center' },

  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: espaco.secao, gap: espaco.padrao },
  aviso: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center' },
  // Estado vazio: o símbolo num círculo tingido do acento (72 pt, só enfeite).
  vazioIcone: {
    width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center',
    backgroundColor: acentoSuave(ac, 0.12),
  },
  vazioIconeNeutro: { backgroundColor: c.preench },
  vazioIconeErro: { backgroundColor: acentoSuave(perigo, 0.12) },
  avisoPequeno: { ...tipo.nota, color: c.rotulo2 },
  conteudo: { padding: espaco.padrao, paddingBottom: espaco.heroi, gap: espaco.padrao },

  // Cartão sobre o fundo: o resumo, o podcast e o roteiro — no raio do tema
  // (o mesmo do texto no leitor) e com a sombra curta nos temas claros.
  cartao: {
    backgroundColor: c.celula, borderRadius: v.raioCartao, padding: 20, gap: espaco.medio,
    ...sombraDoCartao(c, v),
  },

  md: { gap: espaco.pequeno },
  negrito: { fontWeight: '700' },
  mdTitulo: { ...tipo.titulo3, ...estiloTitulo(v), color: c.rotulo, marginTop: espaco.pequeno },
  mdTexto: { ...tipo.chamada, color: c.rotulo, flex: 1 },
  mdItem: { flexDirection: 'row', gap: espaco.pequeno },
  mdMarca: { ...tipo.chamada, color: c.rotulo2, minWidth: 16 },

  quizPergunta: {
    ...tipo.destaque, ...estiloTitulo(v), color: c.rotulo,
    paddingHorizontal: espaco.micro, marginBottom: espaco.pequeno,
  },
  quizGrupo: { marginBottom: espaco.ar },
  quizRefazer: { marginTop: espaco.medio },
  placar: { ...tipo.titulo3, ...estiloTitulo(v), color: c.rotulo, textAlign: 'center' },

  podcast: { gap: espaco.padrao },
  podcastCabeca: { flexDirection: 'row', alignItems: 'center', gap: espaco.medio },
  podcastIcone: { width: 48, height: 48, borderRadius: raio.medio, alignItems: 'center', justifyContent: 'center' },
  podcastTextos: { flex: 1, minWidth: 0, gap: 2 },
  podcastTitulo: { ...tipo.destaque, ...estiloTitulo(v), color: c.rotulo },

  perguntarVazio: { alignItems: 'center', gap: espaco.medio, paddingTop: espaco.secao, paddingHorizontal: espaco.padrao },
  troca: { gap: espaco.pequeno },
  balaoEu: {
    alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: ac, borderRadius: raio.grande,
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.pequeno,
  },
  // Texto sobre o acento na cor que o tema manda (branco; preto no âmbar).
  balaoEuTexto: { ...tipo.corpo, color: v.sobreAcento },
  balaoIa: {
    alignSelf: 'stretch', backgroundColor: c.celula, borderRadius: raio.grande,
    padding: espaco.medio, gap: espaco.pequeno,
  },

  entrada: {
    flexDirection: 'row', alignItems: 'flex-end', gap: espaco.micro,
    paddingLeft: espaco.padrao, paddingRight: espaco.pequeno, paddingTop: espaco.pequeno, paddingBottom: espaco.ar,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separador, backgroundColor: c.fundo,
  },
  campo: {
    flex: 1, ...tipo.corpo, color: c.rotulo, maxHeight: 120, minHeight: 40,
    backgroundColor: c.preench, borderRadius: raio.grande,
    paddingHorizontal: espaco.padrao, paddingTop: 9, paddingBottom: 9,
  },
  enviar: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
