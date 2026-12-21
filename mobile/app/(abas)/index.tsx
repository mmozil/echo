// Biblioteca — a primeira aba.
//
// Regras da Apple (developer.apple.com, arquivadas em `.docs/apple-hig.md`):
// · «Order content by relative importance» — o livro que esta' sendo lido
//   abre a tela, com o progresso a' vista.
// · Titulo grande de 34/41 que rola com o conteudo; quando ele some, a barra
//   de cima ganha desfoque e o titulo pequeno (o comportamento do iOS).
// · «Adicionar» e' o «+» da barra de cima — o lugar do iPhone para criar algo
//   na tela onde se esta'. Antes era um botao flutuante, padrao do Android.
// · Capa de livro como na Apple Books: quina de 4 pt, filete e sombra curta;
//   e o «…» embaixo de cada capa, porque toque-e-segure nao se descobre.
// · Opcoes do livro em FOLHA DE ACOES nativa (`ActionSheetIOS`), nao em
//   alerta: alerta e' para avisar; escolher entre acoes e' folha de acoes.
// · «Sair da conta» saiu daqui e vive nos Ajustes, como em todo app do iPhone.
import { useEffect, useMemo, useState } from 'react';
import {
  ActionSheetIOS, ActivityIndicator, Alert, Platform, Pressable, RefreshControl, StyleSheet, Text, View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import {
  coverUrl, listDocuments, initAuthToken, estaLegivel, enviarArquivo, tentarDeNovo,
  apagarDocumento, renomearDocumento, fraseDoErro, type DocSummary,
} from '@/lib/api';
import { livrosBaixados, apagarBaixado, baixandoAgora, cancelarDownload, type Manifesto } from '@/lib/offline';
import {
  tipo, espaco, raio, perigo, useTema, useAcento, useSistema, acentoSuave, type Paleta,
} from '@/lib/theme';
import { Toque, Progresso } from '@/components/Toque';
import { Folha } from '@/components/Folha';
import { useEspacoDaBarra } from '@/components/BarraAbas';
import {
  BarraTopo, BotaoVidro, Botao, Capa, Celula, Secao, Simbolo, TituloGrande, useRolagem, ALTURA_BARRA,
} from '@/components/ios';

export default function Biblioteca() {
  const c = useTema();
  const ac = useAcento();
  const sis = useSistema();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const ins = useSafeAreaInsets();
  const espacoBarra = useEspacoDaBarra();
  const { y, onScroll } = useRolagem();
  const qc = useQueryClient();
  const [atualizando, setAtualizando] = useState(false);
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

  const { data: docs, isLoading, error } = useQuery({
    queryKey: ['documents'],
    queryFn: listDocuments,
    enabled: autenticado,
    // Enquanto algum livro está sendo preparado no servidor, a lista se
    // atualiza sozinha a cada 2 s — o cartão mostra o andamento.
    refetchInterval: (q) =>
      (q.state.data ?? []).some(d => d.status === 'processando' || d.status === 'acrescentando') ? 2000 : false,
  });

  const [adicionarAberto, setAdicionarAberto] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [baixados, setBaixados] = useState<Manifesto[]>([]);

  useEffect(() => {
    if ((error as any)?.response?.status === 401) router.replace('/login');
  }, [error]);

  // 401 leva ao login; qualquer outro erro PRECISA aparecer. Antes ficava so'
  // no console e a tela mostrava «Sua biblioteca está vazia» — a leitura de
  // quem esta' do outro lado e' «perdi meus livros», nao «a rede caiu».
  const erroDeRede = !!error && (error as any)?.response?.status !== 401;

  // Sem rede: o que está baixado no iPhone continua abrindo e tocando.
  useEffect(() => {
    if (erroDeRede) livrosBaixados().then(setBaixados).catch(() => setBaixados([]));
  }, [erroDeRede]);

  // ── Adicionar ───────────────────────────────────────────────────────────
  // 🚨 O seletor do iOS já mostra iCloud Drive, Google Drive, OneDrive e
  //    Dropbox (quando os apps estão instalados): é o mesmo «Arquivos».
  async function escolherArquivos() {
    const r = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.length) return;
    const recusados: string[] = [];
    for (let i = 0; i < r.assets.length; i++) {
      const a = r.assets[i];
      setEnviando(r.assets.length > 1 ? `Enviando ${i + 1} de ${r.assets.length}: ${a.name}` : `Enviando ${a.name}`);
      try {
        await enviarArquivo({ uri: a.uri, name: a.name, mimeType: a.mimeType });
      } catch (e: any) {
        recusados.push(`${a.name}: ${fraseDoErro(e)}`);
      }
    }
    setEnviando(null);
    await qc.invalidateQueries({ queryKey: ['documents'] });
    if (recusados.length) Alert.alert(recusados.length > 1 ? 'Alguns não entraram' : 'Não entrou', recusados.join('\n\n'));
  }

  function adicionar(destino: () => void, esperarFolha = false) {
    setAdicionarAberto(false);
    // 🚨 O seletor do iOS não abre enquanto a folha (Modal) ainda sai de cena.
    if (esperarFolha) setTimeout(destino, 380);
    else destino();
  }

  // ── Ações no livro ──────────────────────────────────────────────────────
  // Folha de ações nativa no iPhone; fora dele, o alerta com os mesmos botões.
  function acoes(titulo: string, mensagem: string | undefined, botoes: Array<{
    texto: string; destrutivo?: boolean; fazer: () => void;
  }>) {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: titulo,
          message: mensagem,
          options: [...botoes.map(b => b.texto), 'Cancelar'],
          cancelButtonIndex: botoes.length,
          destructiveButtonIndex: botoes.map((b, i) => (b.destrutivo ? i : -1)).filter(i => i >= 0),
        },
        (i) => { if (i < botoes.length) botoes[i].fazer(); },
      );
      return;
    }
    Alert.alert(titulo, mensagem, [
      { text: 'Cancelar', style: 'cancel' },
      ...botoes.map(b => ({ text: b.texto, style: b.destrutivo ? 'destructive' as const : 'default' as const, onPress: b.fazer })),
    ]);
  }

  function opcoesDoLivro(d: DocSummary) {
    if (d.status === 'erro') {
      acoes(d.title, d.status_detalhe || 'Não deu certo preparar este documento.', [
        { texto: 'Tentar de novo', fazer: async () => {
          try { await tentarDeNovo(d.id); } catch (e) { Alert.alert('Não deu certo', fraseDoErro(e)); }
          qc.invalidateQueries({ queryKey: ['documents'] });
        } },
        { texto: 'Apagar', destrutivo: true, fazer: () => apagar(d) },
      ]);
      return;
    }
    if (d.status === 'processando') {
      Alert.alert(d.title, (d.status_detalhe || 'Preparando o documento') + '. Ele abre assim que terminar.');
      return;
    }
    acoes(d.title, undefined, [
      ...(Platform.OS === 'ios' ? [{ texto: 'Renomear', fazer: () => renomear(d) }] : []),
      { texto: 'Apagar', destrutivo: true, fazer: () => apagar(d) },
    ]);
  }

  function renomear(d: DocSummary) {
    Alert.prompt('Renomear', undefined, async (novo?: string) => {
      if (!novo?.trim() || novo.trim() === d.title) return;
      try { await renomearDocumento(d.id, novo.trim()); } catch (e) { Alert.alert('Não deu certo', fraseDoErro(e)); }
      qc.invalidateQueries({ queryKey: ['documents'] });
    }, 'plain-text', d.title);
  }

  function apagar(d: DocSummary) {
    Alert.alert(`Apagar «${d.title}»?`, 'O livro, o progresso e os marcadores somem da web e do iPhone.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Apagar', style: 'destructive', onPress: async () => {
        try {
          await apagarDocumento(d.id);
          // Baixando este livro? Para ANTES de apagar a pasta (senão o download
          // segue gravando nela) — mas só depois que o servidor apagou: se ele
          // recusar, o livro continua e o download não pode ter morrido calado.
          if (baixandoAgora() === d.id) cancelarDownload(true);
          await apagarBaixado(d.id).catch(() => {});
        } catch (e) { Alert.alert('Não apaguei', fraseDoErro(e)); }
        qc.invalidateQueries({ queryKey: ['documents'] });
      } },
    ]);
  }

  async function atualizar() {
    setAtualizando(true);
    await qc.invalidateQueries({ queryKey: ['documents'] });
    setAtualizando(false);
  }

  const barra = (
    <BarraTopo
      titulo="Biblioteca"
      rolagem={y}
      direita={
        <BotaoVidro simbolo="plus" rotulo="Adicionar" dica="Arquivo, fotos de páginas, texto ou link"
          onPress={() => setAdicionarAberto(true)} />
      }
    />
  );

  if (!autenticado) {
    return <View style={[estilos.tela, estilos.centro]}><ActivityIndicator color={c.rotulo3} /></View>;
  }

  // Em andamento = tem progresso e nao terminou. O mais recente abre a tela.
  const emCurso = (docs ?? [])
    .filter(d => estaLegivel(d))
    .filter(d => (d.current_chunk ?? 0) > 0 && (d.current_chunk ?? 0) < (d.total_chunks ?? 1) - 1)
    .sort((a, b) => String(b.last_read_at ?? '').localeCompare(String(a.last_read_at ?? '')));
  const retomar = emCurso[0];
  const demais = (docs ?? []).filter(d => d.id !== retomar?.id);

  // Só abre o que está pronto; o resto explica o que está acontecendo.
  const abrir = (d: DocSummary) => (estaLegivel(d) ? router.push(`/reader/${d.id}` as any) : opcoesDoLivro(d));

  return (
    <View style={estilos.tela}>
      <Animated.FlatList
        data={demais}
        keyExtractor={(d) => d.id}
        numColumns={2}
        columnWrapperStyle={estilos.colunas}
        contentContainerStyle={[estilos.conteudo, { paddingTop: ins.top + ALTURA_BARRA, paddingBottom: espacoBarra }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={c.rotulo3}
            progressViewOffset={ins.top + ALTURA_BARRA} />
        }
        ListHeaderComponent={
          <View>
            <TituloGrande>Biblioteca</TituloGrande>

            {enviando ? (
              <View style={estilos.faixa} accessibilityLiveRegion="polite">
                <ActivityIndicator color={ac} />
                <Text numberOfLines={2} style={estilos.faixaTexto}>{enviando}</Text>
              </View>
            ) : null}

            {isLoading && !docs ? <Esqueleto /> : null}

            {retomar ? (
              <View style={estilos.bloco}>
                <Text style={estilos.blocoTitulo} accessibilityRole="header">Continuar</Text>
                <CartaoRetomar item={retomar} onPress={() => abrir(retomar)} />
              </View>
            ) : null}

            {demais.length ? (
              <Text style={estilos.blocoTitulo} accessibilityRole="header">
                {retomar ? 'Outros livros' : 'Seus livros'}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          erroDeRede ? (
            <View style={estilos.vazio}>
              <Simbolo nome="wifi.slash" tamanho={48} cor={c.rotulo3} />
              <Text style={estilos.vazioTitulo}>Sem conexão</Text>
              <Text style={estilos.vazioTexto}>
                {baixados.length
                  ? 'Seus livros estão salvos no servidor. Os baixados abaixo tocam sem internet.'
                  : 'Seus livros estão salvos no servidor — só a conexão falhou agora.'}
              </Text>
              {baixados.length ? (
                <Secao titulo="Baixados neste iPhone" estilo={estilos.baixados}>
                  {baixados.map(m => (
                    <Celula
                      key={m.docId}
                      icone="arrow.down.circle.fill"
                      corIcone={sis.verde}
                      titulo={m.titulo}
                      subtitulo={Object.keys(m.trechos).length === m.total ? 'Baixado inteiro'
                        : `${Object.keys(m.trechos).length} de ${m.total} trechos`}
                      seta
                      rotulo={`Abrir ${m.titulo}, baixado`}
                      onPress={() => router.push(`/reader/${m.docId}` as any)}
                    />
                  ))}
                </Secao>
              ) : null}
              <Botao titulo="Tentar de novo" variante="cinza" tamanho="medio" icone="arrow.clockwise" onPress={atualizar} />
            </View>
          ) : !isLoading && !retomar ? (
            <View style={estilos.vazio}>
              <Simbolo nome="books.vertical" tamanho={56} cor={c.rotulo3} />
              <Text style={estilos.vazioTitulo}>Sua biblioteca está vazia</Text>
              <Text style={estilos.vazioTexto}>
                Adicione um PDF, um livro digital, fotos das páginas de um livro físico, um texto ou um link.
              </Text>
              <Botao titulo="Adicionar" icone="plus" onPress={() => setAdicionarAberto(true)} />
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <CartaoLivro item={item} onPress={() => abrir(item)} onOpcoes={() => opcoesDoLivro(item)} />
        )}
      />

      {barra}

      <Folha aberta={adicionarAberto} titulo="Adicionar" aoFechar={() => setAdicionarAberto(false)} fundo="agrupado">
        <Secao estilo={estilos.secaoFolha}>
          <Celula icone="camera" quadro={sis.azul} titulo="Fotografar páginas"
            subtitulo="Livro físico: o texto é lido da foto" seta
            onPress={() => adicionar(() => router.push('/fotos?origem=camera'))} />
          <Celula icone="photo.on.rectangle" quadro={sis.verde} titulo="Fotos da galeria"
            subtitulo="Páginas já fotografadas, na ordem que você tocar" seta
            onPress={() => adicionar(() => router.push('/fotos?origem=galeria'))} />
          <Celula icone="doc" quadro={sis.laranja} titulo="Arquivo"
            subtitulo="PDF, EPUB, Word, TXT — do iPhone, iCloud, Drive, OneDrive ou Dropbox" seta
            onPress={() => adicionar(() => {
              escolherArquivos().catch((e) => { setEnviando(null); Alert.alert('Não deu certo', fraseDoErro(e)); });
            }, true)} />
          <Celula icone="doc.on.clipboard" quadro={sis.indigo} titulo="Colar texto"
            subtitulo="Um artigo, um e-mail, qualquer texto" seta
            onPress={() => adicionar(() => router.push('/adicionar?modo=texto'))} />
          <Celula icone="link" quadro={sis.ciano} titulo="Link"
            subtitulo="Página da web ou arquivo compartilhado" seta
            onPress={() => adicionar(() => router.push('/adicionar?modo=link'))} />
        </Secao>
      </Folha>
    </View>
  );
}

// ── Espera ────────────────────────────────────────────────────────────────
// 🚨 «Show something as soon as possible» — a forma do conteudo diz «esta'
//    vindo, e vem assim»; a roda sozinha faz a tela parecer quebrada.
function Esqueleto() {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  return (
    <View accessibilityLabel="Carregando sua biblioteca">
      <View style={[estilos.osso, { height: 156, borderRadius: raio.cartao, marginBottom: espaco.ar }]} />
      <View style={[estilos.osso, { height: 22, width: 140, marginBottom: espaco.medio }]} />
      <View style={estilos.colunas}>
        {[0, 1].map(i => (
          <View key={i} style={estilos.esqueletoCartao}>
            <View style={[estilos.osso, { aspectRatio: 0.7, borderRadius: raio.capa }]} />
            <View style={[estilos.osso, { height: 15, marginTop: espaco.pequeno }]} />
            <View style={[estilos.osso, { height: 12, width: '55%', marginTop: espaco.micro }]} />
          </View>
        ))}
      </View>
    </View>
  );
}

// ── O que esta' sendo lido agora ──────────────────────────────────────────
function CartaoRetomar({ item, onPress }: { item: DocSummary; onPress: () => void }) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const f = (item.current_chunk ?? 0) / Math.max(1, (item.total_chunks ?? 1) - 1);
  const pct = Math.round(f * 100);

  return (
    <Toque
      rotulo={`Continuar ${item.title}, ${pct} por cento lido`}
      onPress={onPress}
      escala={0.98}
      vibrar
      alvoMinimo={false}
      style={[estilos.retomar, { shadowColor: c.sombra }]}
    >
      <Capa url={coverUrl(item.id)} titulo={item.title} largura={92} sem={item.has_cover === false} />
      <View style={estilos.retomarCorpo}>
        <Text numberOfLines={2} style={estilos.retomarTitulo}>{item.title}</Text>
        <Text style={estilos.retomarMeta}>{pct}% lido · {paginas(item.total_pages)}</Text>
        <View style={estilos.retomarBarra}>
          <Progresso fracao={f} cor={ac} fundo={c.preench} altura={4} />
        </View>
        <View style={estilos.retomarAcao}>
          <Simbolo nome="play.fill" tamanho={13} cor={ac} />
          <Text style={estilos.retomarAcaoTexto}>Continuar ouvindo</Text>
        </View>
      </View>
    </Toque>
  );
}

// ── Cartao da grade ───────────────────────────────────────────────────────
function CartaoLivro({ item, onPress, onOpcoes }: {
  item: DocSummary; onPress: () => void; onOpcoes: () => void;
}) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const f = (item.current_chunk ?? 0) / Math.max(1, (item.total_chunks ?? 1) - 1);
  const comecou = (item.current_chunk ?? 0) > 0;
  // Recebendo páginas novas, o livro continua aberto: capa normal, só a meta avisa.
  const preparando = item.status === 'processando';
  const acrescentando = item.status === 'acrescentando';
  const falhou = item.status === 'erro';
  const andamento = preparando && item.progresso_total
    ? (item.progresso_atual ?? 0) / Math.max(1, item.progresso_total) : null;

  const rotulo = falhou ? `${item.title}. Não deu certo: ${item.status_detalhe || ''}. Toque para ver as opções.`
    : preparando || acrescentando ? `${item.title}. ${item.status_detalhe || 'Preparando'}.`
    : comecou ? `${item.title}, ${Math.round(f * 100)} por cento lido` : item.title;

  return (
    <View style={estilos.cartao}>
      <Toque
        rotulo={rotulo}
        dica={!preparando && !falhou ? 'Toque e segure para renomear ou apagar' : undefined}
        onPress={onPress}
        onLongPress={onOpcoes}
        escala={0.97}
        alvoMinimo={false}
      >
        {/* Capa só existe depois de pronto: pedir antes é 404 e o cartão piscaria. */}
        <Capa url={coverUrl(item.id)} titulo={item.title} sem={preparando || falhou || item.has_cover === false}>
          {preparando || falhou ? (
            <View style={estilos.capaEstado}>
              {preparando ? <ActivityIndicator color="#FFFFFF" />
                : <Simbolo nome="exclamationmark.triangle.fill" tamanho={28} cor="#FFFFFF" />}
              <Text numberOfLines={3} style={estilos.capaEstadoTexto}>
                {falhou ? (item.status_detalhe || 'Não deu certo') : (item.status_detalhe || 'Preparando')}
              </Text>
              {andamento != null ? (
                <View style={estilos.capaEstadoBarra}>
                  <Progresso fracao={andamento} cor="#FFFFFF" fundo="rgba(255,255,255,0.3)" altura={3} />
                </View>
              ) : null}
            </View>
          ) : null}
        </Capa>
      </Toque>

      <View style={estilos.cartaoRodape}>
        {/* O título também abre o livro (quem toca no nome espera abrir). Fica fora da
            árvore de acessibilidade: o botão é a capa, e o leitor de tela lê o texto como texto. */}
        <Pressable accessible={false} accessibilityLabel={item.title} onPress={onPress} onLongPress={onOpcoes}
          style={estilos.cartaoTextos}>
          <Text numberOfLines={2} style={estilos.cartaoTitulo}>{item.title}</Text>
          <Text numberOfLines={1} style={[estilos.cartaoMeta, falhou && estilos.cartaoMetaErro]}>
            {falhou ? 'Não deu certo'
              : preparando ? 'Preparando'
              : acrescentando ? 'Acrescentando páginas'
              : `${comecou ? `${Math.round(f * 100)}% · ` : ''}${paginas(item.total_pages)}`}
          </Text>
        </Pressable>
        {/* O «…» da Apple Books: as opções à vista, sem depender do gesto. */}
        <Toque rotulo={`Opções de ${item.title}`} onPress={onOpcoes} escala={0.85} alvoMinimo={false}
          style={estilos.reticencias}>
          <Simbolo nome="ellipsis" tamanho={17} cor={c.rotulo2} peso="semibold" />
        </Toque>
      </View>
    </View>
  );
}

const paginas = (n: number) => `${n} ${n === 1 ? 'página' : 'páginas'}`;

const criarEstilos = (c: Paleta, ac: string) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  centro: { alignItems: 'center', justifyContent: 'center' },
  conteudo: { paddingHorizontal: espaco.padrao, gap: espaco.ar },
  colunas: { flexDirection: 'row', gap: espaco.padrao },

  faixa: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.medio,
    backgroundColor: c.celula, borderRadius: raio.medio, padding: espaco.medio, marginBottom: espaco.padrao,
  },
  faixaTexto: { ...tipo.subtitulo, color: c.rotulo, flex: 1 },

  osso: { backgroundColor: c.preench, borderRadius: raio.pequeno, width: '100%' },
  esqueletoCartao: { flex: 1 },

  bloco: { marginBottom: espaco.ar },
  blocoTitulo: { ...tipo.titulo3, fontWeight: '700', color: c.rotulo, marginBottom: espaco.medio },

  // continuar
  retomar: {
    flexDirection: 'row', gap: espaco.padrao,
    backgroundColor: c.celula, borderRadius: raio.cartao, padding: espaco.padrao,
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 2,
  },
  retomarCorpo: { flex: 1, minWidth: 0, justifyContent: 'center' },
  retomarTitulo: { ...tipo.destaque, color: c.rotulo },
  retomarMeta: { ...tipo.subtitulo, color: c.rotulo2, marginTop: 2 },
  retomarBarra: { marginTop: espaco.medio, marginBottom: espaco.medio },
  retomarAcao: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    backgroundColor: acentoSuave(ac, 0.14), borderRadius: raio.pilula,
    paddingHorizontal: espaco.medio, paddingVertical: 7,
  },
  retomarAcaoTexto: { ...tipo.subtitulo, fontWeight: '600', color: ac },

  // grade
  cartao: { flex: 1, minWidth: 0 },
  capaEstado: {
    ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center', justifyContent: 'center', gap: espaco.pequeno, padding: espaco.medio,
  },
  capaEstadoTexto: { ...tipo.nota, color: '#FFFFFF', textAlign: 'center' },
  capaEstadoBarra: { alignSelf: 'stretch', marginTop: espaco.micro },
  cartaoRodape: { flexDirection: 'row', alignItems: 'flex-start', marginTop: espaco.pequeno, gap: espaco.micro },
  cartaoTextos: { flex: 1, minWidth: 0 },
  cartaoTitulo: { ...tipo.subtitulo, fontWeight: '600', color: c.rotulo },
  cartaoMeta: { ...tipo.nota, color: c.rotulo2, marginTop: 2 },
  cartaoMetaErro: { color: perigo },
  reticencias: { width: 32, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },

  // vazio
  vazio: { alignItems: 'center', paddingTop: espaco.heroi, paddingHorizontal: espaco.padrao, gap: espaco.medio },
  vazioTitulo: { ...tipo.titulo2, color: c.rotulo, textAlign: 'center', marginTop: espaco.pequeno },
  vazioTexto: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center', marginBottom: espaco.pequeno },
  baixados: { alignSelf: 'stretch', marginTop: espaco.padrao, marginBottom: espaco.padrao },
  secaoFolha: { marginBottom: 0 },
});
