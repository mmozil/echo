// Biblioteca — a tela raiz.
//
// O que mudou, e por que (regras lidas em developer.apple.com, 25/09/2026,
// arquivadas em `.docs/apple-hig.md`):
//
// · «Order content by relative importance.» — o livro que esta' sendo lido
//   agora abre a tela, com o progresso a' vista. Antes os tres apareciam
//   iguais, e o dado de progresso JA' VINHA da API (`current_chunk`,
//   `last_read_at`) e era jogado fora.
// · Titulo grande de 34/41, o tamanho que a Apple publica para tela raiz.
//   Antes a tela nao tinha titulo nenhum — so' o logo e um «Sair».
// · «Don't assign the primary role to a button that performs a destructive
//   action» — sair da conta era o UNICO botao do topo, no canto onde o polegar
//   bate sem querer, e saia sem perguntar. Agora confirma.
// · «Always include a press state for a custom button» — o cartao respondia
//   com `opacity`, que nao lê como toque. Agora e' mola na escala.
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Platform, RefreshControl, StyleSheet, Text, View,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import Svg, { Path } from 'react-native-svg';
import {
  coverUrl, listDocuments, logout, initAuthToken, estaLegivel, enviarArquivo, tentarDeNovo,
  apagarDocumento, renomearDocumento, fraseDoErro, type DocSummary,
} from '@/lib/api';
import { livrosBaixados, apagarBaixado, baixandoAgora, cancelarDownload, type Manifesto } from '@/lib/offline';
import { tipo, espaco, raio, perigo, useTema, useAcento, type Paleta } from '@/lib/theme';
import { Toque, Progresso } from '@/components/Toque';
import { Folha, LinhaFolha } from '@/components/Folha';
import { MenuBolha, IconeInicio, IconeBuscar, IconeContinuar, IconeAjustes } from '@/components/MenuBolha';


export default function Biblioteca() {
  const c = useTema();
  const ACENTO_ = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ACENTO_), [c, ACENTO_]);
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

  // ── Ações no cartão ─────────────────────────────────────────────────────
  function opcoesDoLivro(d: DocSummary) {
    if (d.status === 'erro') {
      Alert.alert(d.title, d.status_detalhe || 'Não deu certo preparar este documento.', [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Apagar', style: 'destructive', onPress: () => apagar(d) },
        { text: 'Tentar de novo', onPress: async () => {
          try { await tentarDeNovo(d.id); } catch (e) { Alert.alert('Não deu certo', fraseDoErro(e)); }
          qc.invalidateQueries({ queryKey: ['documents'] });
        } },
      ]);
      return;
    }
    if (d.status === 'processando') {
      Alert.alert(d.title, (d.status_detalhe || 'Preparando o documento') + '. Ele abre assim que terminar.');
      return;
    }
    Alert.alert(d.title, undefined, [
      { text: 'Cancelar', style: 'cancel' },
      ...(Platform.OS === 'ios' ? [{ text: 'Renomear', onPress: () => renomear(d) }] : []),
      { text: 'Apagar', style: 'destructive' as const, onPress: () => apagar(d) },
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

  // 🚨 Sair e' destrutivo o bastante para perguntar: quem sai perde a sessao e
  //    precisa da senha de volta, e o botao fica no canto do polegar.
  function sair() {
    Alert.alert('Sair da conta?', 'Você vai precisar entrar de novo com e-mail e senha.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair', style: 'destructive',
        onPress: async () => { await logout(); router.replace('/login'); },
      },
    ]);
  }

  if (!autenticado) {
    return <View style={[estilos.tela, estilos.centro]}><ActivityIndicator color={c.ink} /></View>;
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
    <SafeAreaView style={estilos.tela} edges={['top', 'left', 'right']}>
      <FlatList
        data={demais}
        keyExtractor={(d) => d.id}
        numColumns={2}
        columnWrapperStyle={{ gap: espaco.padrao }}
        contentContainerStyle={estilos.conteudo}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={c.mist} />
        }
        ListHeaderComponent={
          <View>
            <View style={estilos.topo}>
              <Text style={estilos.tituloGrande} accessibilityRole="header">Biblioteca</Text>
              <View style={estilos.topoAcoes}>
                <Toque rotulo="Adicionar" dica="Arquivo, fotos de páginas, texto ou link"
                  onPress={() => setAdicionarAberto(true)} style={estilos.adicionarBotao}>
                  <IconeMais />
                </Toque>
                <Toque rotulo="Sair da conta" dica="Pede confirmação" onPress={sair} style={estilos.sairBotao}>
                  <IconeSair />
                </Toque>
              </View>
            </View>

            {enviando ? (
              <View style={estilos.faixa} accessibilityLiveRegion="polite">
                <ActivityIndicator color={ACENTO_} />
                <Text numberOfLines={2} style={estilos.faixaTexto}>{enviando}</Text>
              </View>
            ) : null}

            {isLoading && !docs ? <Esqueleto /> : null}

            {retomar ? (
              <View style={estilos.secao}>
                <Text style={estilos.secaoTitulo}>Continuar</Text>
                <CartaoRetomar item={retomar} onPress={() => abrir(retomar)} />
              </View>
            ) : null}

            {demais.length ? (
              <Text style={[estilos.secaoTitulo, estilos.secaoTituloGrade]}>
                {retomar ? 'Outros livros' : 'Seus livros'}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          erroDeRede ? (
            <View style={estilos.vazio}>
              <Text style={estilos.vazioTitulo}>Sem conexão</Text>
              <Text style={estilos.vazioTexto}>
                {baixados.length
                  ? 'Seus livros estão salvos no servidor. Os baixados abaixo tocam sem internet.'
                  : 'Seus livros estão salvos no servidor — só a conexão falhou agora.'}
              </Text>
              {baixados.map(m => (
                <Toque key={m.docId} rotulo={`Abrir ${m.titulo}, baixado`} onPress={() => router.push(`/reader/${m.docId}` as any)}
                  style={estilos.baixadoLinha} alvoMinimo={false}>
                  <Text numberOfLines={1} style={estilos.baixadoTitulo}>{m.titulo}</Text>
                  <Text style={estilos.baixadoMeta}>
                    {Object.keys(m.trechos).length === m.total ? 'Baixado inteiro' : `${Object.keys(m.trechos).length} de ${m.total} trechos`}
                  </Text>
                </Toque>
              ))}
              <Toque rotulo="Tentar de novo" onPress={atualizar} style={estilos.vazioBotao} alvoMinimo={false}>
                <Text style={estilos.vazioBotaoTexto}>Tentar de novo</Text>
              </Toque>
            </View>
          ) : !isLoading && !retomar ? (
            <View style={estilos.vazio}>
              <Text style={estilos.vazioTitulo}>Sua biblioteca está vazia</Text>
              <Text style={estilos.vazioTexto}>
                Adicione um PDF, um livro digital, fotos das páginas de um livro físico, um texto ou um link.
              </Text>
              <Toque rotulo="Adicionar" onPress={() => setAdicionarAberto(true)} style={estilos.vazioBotao} alvoMinimo={false}>
                <Text style={estilos.vazioBotaoTexto}>Adicionar</Text>
              </Toque>
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <CartaoLivro item={item} onPress={() => abrir(item)} onLongPress={() => opcoesDoLivro(item)} />
        )}
      />

      <Folha aberta={adicionarAberto} titulo="Adicionar" aoFechar={() => setAdicionarAberto(false)}>
        <LinhaFolha texto="Fotografar páginas" aviso="Livro físico: o texto é lido da foto"
          ativo={false} onPress={() => { setAdicionarAberto(false); router.push('/fotos?origem=camera'); }} />
        <LinhaFolha texto="Fotos da galeria" aviso="Páginas já fotografadas, na ordem que você tocar"
          ativo={false} onPress={() => { setAdicionarAberto(false); router.push('/fotos?origem=galeria'); }} />
        <LinhaFolha texto="Arquivo" aviso="PDF, EPUB, Word, TXT — do iPhone, iCloud, Drive, OneDrive ou Dropbox"
          ativo={false} onPress={() => {
            setAdicionarAberto(false);
            // 🚨 O seletor do iOS não abre enquanto a folha (Modal) ainda sai de cena.
            setTimeout(() => escolherArquivos().catch((e) => { setEnviando(null); Alert.alert('Não deu certo', fraseDoErro(e)); }), 380);
          }} />
        <LinhaFolha texto="Colar texto" aviso="Um artigo, um e-mail, qualquer texto"
          ativo={false} onPress={() => { setAdicionarAberto(false); router.push('/adicionar?modo=texto'); }} />
        <LinhaFolha texto="Link" aviso="Página da web ou arquivo compartilhado"
          ativo={false} onPress={() => { setAdicionarAberto(false); router.push('/adicionar?modo=link'); }} />
      </Folha>

      {/* 🚨 Todo item leva a um destino REAL. Item de menu que nao vai a lugar
          nenhum e' beco — e e' o que o proprio `validar_fluxo.py` proibe. */}
      <MenuBolha
        margemInferior={espaco.ar}
        itens={[
          {
            chave: 'inicio',
            rotulo: 'Início',
            dica: 'Sua biblioteca',
            icone: IconeInicio,
            onPress: () => {},
            desabilitado: true,   // ja' estamos aqui
          },
          {
            chave: 'buscar',
            rotulo: 'Buscar',
            dica: 'Em todos os livros',
            icone: IconeBuscar,
            onPress: () => router.push('/buscar' as any),
          },
          {
            chave: 'continuar',
            rotulo: retomar ? 'Continuar' : 'Nada em leitura',
            dica: retomar ? retomar.title : undefined,
            icone: IconeContinuar,
            destaque: !!retomar,
            desabilitado: !retomar,
            onPress: () => { if (retomar) abrir(retomar); },
          },
          {
            chave: 'ajustes',
            rotulo: 'Ajustes',
            dica: 'Voz, conta e aparência',
            icone: IconeAjustes,
            onPress: () => router.push('/ajustes' as any),
          },
        ]}
      />
    </SafeAreaView>
  );
}

// ── Espera ────────────────────────────────────────────────────────────────
// 🚨 «Show something as soon as possible» — a roda girando faz a tela parecer
//    quebrada. A forma do conteudo diz «esta' vindo, e vem assim».
function Esqueleto() {
  const c = useTema();
  const ACENTO_ = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ACENTO_), [c, ACENTO_]);
  return (
    <View accessibilityLabel="Carregando sua biblioteca">
      <View style={[estilos.osso, { height: 96, borderRadius: raio.grande, marginBottom: espaco.ar }]} />
      <View style={[estilos.osso, { height: 20, width: 130, marginBottom: espaco.medio }]} />
      <View style={estilos.esqueletoGrade}>
        {[0, 1].map(i => (
          <View key={i} style={estilos.esqueletoCartao}>
            <View style={[estilos.osso, { aspectRatio: 0.72, borderRadius: raio.pequeno }]} />
            <View style={[estilos.osso, { height: 14, marginTop: espaco.pequeno }]} />
            <View style={[estilos.osso, { height: 11, width: '55%', marginTop: espaco.micro }]} />
          </View>
        ))}
      </View>
    </View>
  );
}

// ── O que esta' sendo lido agora ──────────────────────────────────────────
function CartaoRetomar({ item, onPress }: { item: DocSummary; onPress: () => void }) {
  const c = useTema();
  const ACENTO_ = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ACENTO_), [c, ACENTO_]);
  const [semCapa, setSemCapa] = useState(false);
  const f = (item.current_chunk ?? 0) / Math.max(1, (item.total_chunks ?? 1) - 1);
  const pct = Math.round(f * 100);

  return (
    <Toque
      rotulo={`Continuar ${item.title}, ${pct} por cento lido`}
      onPress={onPress}
      escala={0.98}
      alvoMinimo={false}
      style={estilos.retomar}
    >
      <View style={estilos.retomarLinha}>
        <View style={estilos.retomarCapa}>
          {semCapa ? (
            <View style={estilos.capaVazia}>
              <Text numberOfLines={3} style={estilos.capaVaziaTexto}>{item.title}</Text>
            </View>
          ) : (
            <Image
              source={coverUrl(item.id)}
              style={estilos.capaImagem}
              contentFit="cover"
              transition={200}
              onError={() => setSemCapa(true)}
            />
          )}
        </View>

        <View style={estilos.retomarCorpo}>
          <Text numberOfLines={2} style={estilos.retomarTitulo}>{item.title}</Text>
          <Text style={estilos.retomarMeta}>{pct}% lido · {paginas(item.total_pages)}</Text>
          <View style={estilos.retomarBarra}>
            <Progresso fracao={f} cor={ACENTO_} fundo={c.border} altura={4} />
          </View>
          <Text style={estilos.retomarAcao}>Continuar ouvindo</Text>
        </View>
      </View>
    </Toque>
  );
}

// ── Cartao da grade ───────────────────────────────────────────────────────
function CartaoLivro({ item, onPress, onLongPress }: {
  item: DocSummary; onPress: () => void; onLongPress: () => void;
}) {
  const c = useTema();
  const ACENTO_ = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ACENTO_), [c, ACENTO_]);
  const [semCapa, setSemCapa] = useState(false);
  const f = (item.current_chunk ?? 0) / Math.max(1, (item.total_chunks ?? 1) - 1);
  const comecou = (item.current_chunk ?? 0) > 0;
  // Recebendo páginas novas, o livro continua aberto: capa normal, só a meta avisa.
  const preparando = item.status === 'processando';
  const acrescentando = item.status === 'acrescentando';
  const falhou = item.status === 'erro';
  // Capa só existe depois de pronto: pedir antes é 404 e o cartão piscaria.
  const temCapa = !preparando && !falhou && !semCapa;

  const rotulo = falhou ? `${item.title}. Não deu certo: ${item.status_detalhe || ''}. Toque para ver as opções.`
    : preparando || acrescentando ? `${item.title}. ${item.status_detalhe || 'Preparando'}.`
    : comecou ? `${item.title}, ${Math.round(f * 100)} por cento lido` : item.title;

  return (
    <Toque
      rotulo={rotulo}
      dica={!preparando && !falhou ? 'Toque e segure para renomear ou apagar' : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      escala={0.97}
      alvoMinimo={false}
      style={estilos.cartao}
    >
      <View style={estilos.cartaoInterior}>
        <View style={estilos.capa}>
          {preparando || falhou ? (
            <View style={[estilos.capaVazia, estilos.capaEstado]}>
              {preparando ? <ActivityIndicator color="white" /> : <Text style={estilos.capaErroSinal}>!</Text>}
              <Text numberOfLines={4} style={estilos.capaEstadoTexto}>
                {falhou ? (item.status_detalhe || 'Não deu certo') : (item.status_detalhe || 'Preparando')}
              </Text>
            </View>
          ) : !temCapa ? (
            <View style={estilos.capaVazia}>
              <Text numberOfLines={4} style={estilos.capaVaziaTexto}>{item.title}</Text>
            </View>
          ) : (
            <Image
              source={coverUrl(item.id)}
              style={estilos.capaImagem}
              contentFit="cover"
              transition={200}
              onError={() => setSemCapa(true)}
            />
          )}
          {comecou ? (
            <View style={estilos.capaBarra}>
              <Progresso fracao={f} cor={ACENTO_} fundo="rgba(255,255,255,0.28)" altura={3} />
            </View>
          ) : null}
        </View>
        <Text numberOfLines={2} style={estilos.cartaoTitulo}>{item.title}</Text>
        <Text style={[estilos.cartaoMeta, falhou && estilos.cartaoMetaErro]}>
          {falhou ? 'Toque para ver as opções'
            : preparando ? 'Preparando'
            : acrescentando ? 'Acrescentando páginas'
            : `${comecou ? `${Math.round(f * 100)}% · ` : ''}${paginas(item.total_pages)}`}
        </Text>
      </View>
    </Toque>
  );
}

const paginas = (n: number) => `${n} ${n === 1 ? 'página' : 'páginas'}`;

function IconeMais() {
  const c = useTema();
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={c.ink}
      strokeWidth={2.2} strokeLinecap="round">
      <Path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

function IconeSair() {
  const c = useTema();
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.slate}
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <Path d="M16 17l5-5-5-5M21 12H9" />
    </Svg>
  );
}

const criarEstilos = (c: Paleta, ac: string) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.snow },
  centro: { alignItems: 'center', justifyContent: 'center' },
  conteudo: { paddingHorizontal: espaco.padrao, paddingBottom: espaco.heroi, gap: espaco.padrao },

  topo: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingTop: espaco.pequeno, paddingBottom: espaco.padrao,
  },
  tituloGrande: { ...tipo.tituloGrande, color: c.ink },
  sairBotao: { width: 44, height: 44, alignItems: 'flex-end', justifyContent: 'center' },
  topoAcoes: { flexDirection: 'row', alignItems: 'center', gap: espaco.micro },
  adicionarBotao: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: c.cloud,
    alignItems: 'center', justifyContent: 'center',
  },
  faixa: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.medio,
    backgroundColor: c.white, borderRadius: raio.medio, padding: espaco.medio, marginBottom: espaco.padrao,
  },
  faixaTexto: { ...tipo.subtitulo, color: c.ink, flex: 1 },

  osso: { backgroundColor: c.cloud, borderRadius: raio.pequeno, width: '100%' },
  esqueletoGrade: { flexDirection: 'row', gap: espaco.padrao },
  esqueletoCartao: { flex: 1 },

  secao: { marginBottom: espaco.ar },
  secaoTitulo: { ...tipo.destaque, color: c.ink, marginBottom: espaco.medio },
  secaoTituloGrade: { marginTop: espaco.pequeno, marginBottom: espaco.medio },

  // continuar
  retomar: {
    backgroundColor: c.white,
    borderRadius: raio.cartao,
    padding: espaco.medio,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06, shadowRadius: 12, elevation: 3,
  },
  retomarLinha: { flexDirection: 'row', gap: espaco.medio, width: '100%' },
  retomarCapa: {
    width: 84, aspectRatio: 0.72, borderRadius: raio.medio, overflow: 'hidden',
    backgroundColor: c.charcoal,
  },
  retomarCorpo: { flex: 1, minWidth: 0, justifyContent: 'center' },
  retomarTitulo: { ...tipo.destaque, color: c.ink },
  retomarMeta: { ...tipo.nota, color: c.slate, marginTop: espaco.micro },
  retomarBarra: { marginTop: espaco.pequeno, marginBottom: espaco.pequeno },
  retomarAcao: { ...tipo.nota, fontWeight: '600', color: ac },

  // grade
  cartao: { flex: 1 },
  cartaoInterior: { width: '100%' },
  capa: {
    aspectRatio: 0.72, borderRadius: raio.pequeno, overflow: 'hidden',
    backgroundColor: c.charcoal, marginBottom: espaco.pequeno,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12, shadowRadius: 12, elevation: 4,
  },
  capaImagem: { width: '100%', height: '100%' },
  capaVazia: { flex: 1, backgroundColor: c.charcoal, padding: espaco.medio, justifyContent: 'flex-end' },
  capaVaziaTexto: { ...tipo.nota, fontWeight: '700', color: 'white' },
  capaEstado: { justifyContent: 'center', alignItems: 'center', gap: espaco.pequeno },
  capaEstadoTexto: { ...tipo.legenda, color: 'rgba(255,255,255,0.85)', textAlign: 'center' },
  capaErroSinal: { ...tipo.titulo2, color: perigo },
  capaBarra: { position: 'absolute', left: espaco.pequeno, right: espaco.pequeno, bottom: espaco.pequeno },
  cartaoTitulo: { ...tipo.subtitulo, fontWeight: '600', color: c.ink },
  cartaoMeta: { ...tipo.nota, color: c.slate, marginTop: 2 },
  cartaoMetaErro: { color: perigo },
  baixadoLinha: {
    alignSelf: 'stretch', backgroundColor: c.white, borderRadius: raio.medio,
    paddingVertical: espaco.medio, paddingHorizontal: espaco.padrao,
  },
  baixadoTitulo: { ...tipo.destaque, color: c.ink },
  baixadoMeta: { ...tipo.nota, color: c.slate, marginTop: 2 },

  // vazio
  vazio: { alignItems: 'center', paddingTop: espaco.heroi, paddingHorizontal: espaco.ar, gap: espaco.medio },
  vazioTitulo: { ...tipo.titulo3, color: c.ink, textAlign: 'center' },
  vazioTexto: { ...tipo.chamada, color: c.slate, textAlign: 'center' },
  vazioBotao: {
    marginTop: espaco.pequeno, minHeight: 48, paddingHorizontal: espaco.ar,
    borderRadius: raio.pilula, backgroundColor: c.ink,
    alignItems: 'center', justifyContent: 'center',
  },
  vazioBotaoTexto: { ...tipo.destaque, color: c.white },
});
