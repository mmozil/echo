// O que Início e Biblioteca têm em comum: a lista de livros, abrir, as opções
// do livro (renomear, apagar, tentar de novo), o «Adicionar» e os estados de
// espera, vazio e sem conexão.
//
// 21/12/2026 — a Biblioteca virou DUAS abas, no desenho da Apple (Music,
// Podcasts, Livros): o Início abre com o que está sendo ouvido, a Biblioteca
// tem tudo. Antes era uma tela só; tudo o que ela fazia continua aqui, sem
// faltar nada — só mudou de casa.
import { useEffect, useMemo, useState } from 'react';
import {
  ActionSheetIOS, ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import {
  coverUrl, listDocuments, estaLegivel, enviarArquivo, tentarDeNovo, getMe,
  apagarDocumento, renomearDocumento, fraseDoErro, temCapaDeLivro, autorDe, irParaLogin, type DocSummary,
} from '@/lib/api';
import { livrosBaixados, apagarBaixado, baixandoAgora, cancelarDownload, type Manifesto } from '@/lib/offline';
import { tipo, espaco, raio, perigo, useTema, useAcento, useSistema, useVisual, estiloTitulo, type Paleta } from '@/lib/theme';
import { Toque, Progresso } from '@/components/Toque';
import { Folha } from '@/components/Folha';
import { Avatar, BotaoVidro, Botao, Capa, Celula, Secao, Simbolo } from '@/components/ios';

export const paginas = (n: number) => `${n} ${n === 1 ? 'página' : 'páginas'}`;
export const fracaoLida = (d: DocSummary) => (d.current_chunk ?? 0) / Math.max(1, (d.total_chunks ?? 1) - 1);

/** Quem está logado — o avatar mostra as iniciais. */
export function useEu() {
  return useQuery({
    queryKey: ['eu'],
    queryFn: getMe as () => Promise<{ name?: string; email?: string }>,
    staleTime: 5 * 60_000,
  });
}

/** Em andamento = tem progresso e não terminou. O mais recente primeiro. */
export function emAndamento(docs: DocSummary[]) {
  return docs
    .filter(d => estaLegivel(d))
    .filter(d => (d.current_chunk ?? 0) > 0 && (d.current_chunk ?? 0) < (d.total_chunks ?? 1) - 1)
    .sort((a, b) => String(b.last_read_at ?? '').localeCompare(String(a.last_read_at ?? '')));
}

export function useBiblioteca() {
  const qc = useQueryClient();
  const [atualizando, setAtualizando] = useState(false);
  const [adicionarAberto, setAdicionarAberto] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [baixados, setBaixados] = useState<Manifesto[]>([]);

  const { data: docs, isLoading, error } = useQuery({
    queryKey: ['documents'],
    queryFn: listDocuments,
    // Enquanto algum livro está sendo preparado no servidor, a lista se
    // atualiza sozinha a cada 2 s — o cartão mostra o andamento.
    refetchInterval: (q) =>
      (q.state.data ?? []).some(d => d.status === 'processando' || d.status === 'acrescentando') ? 2000 : false,
  });

  useEffect(() => {
    // Sessão vencida: esquece o cache da conta antes do login (outra pessoa pode entrar).
    if ((error as any)?.response?.status === 401) { qc.clear(); irParaLogin(); }
  }, [error]);

  // 401 leva ao login; qualquer outro erro PRECISA aparecer. Antes ficava só
  // no console e a tela mostrava «Sua biblioteca está vazia» — a leitura de
  // quem está do outro lado é «perdi meus livros», não «a rede caiu».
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

  // Só abre o que está pronto; o resto explica o que está acontecendo.
  const abrir = (d: DocSummary) => (estaLegivel(d) ? router.push(`/reader/${d.id}` as any) : opcoesDoLivro(d));

  return {
    docs, isLoading, erroDeRede, baixados, enviando, setEnviando, atualizando, atualizar,
    adicionarAberto, setAdicionarAberto, adicionar, escolherArquivos, opcoesDoLivro, abrir,
  };
}

export type Biblioteca = ReturnType<typeof useBiblioteca>;

// ── O canto do título: «+» e o avatar da conta ────────────────────────────
export function CantoDoTitulo({ aoAdicionar }: { aoAdicionar: () => void }) {
  const { data: eu } = useEu();
  return (
    <>
      <BotaoVidro simbolo="plus" rotulo="Adicionar" dica="Arquivo, fotos de páginas, texto ou link"
        onPress={aoAdicionar} />
      <Avatar nome={eu?.name} onPress={() => router.push('/conta')} />
    </>
  );
}

// ── Folha «Adicionar» ─────────────────────────────────────────────────────
export function FolhaAdicionar({ bib }: { bib: Biblioteca }) {
  const sis = useSistema();
  return (
    <Folha aberta={bib.adicionarAberto} titulo="Adicionar" aoFechar={() => bib.setAdicionarAberto(false)} fundo="agrupado">
      <Secao estilo={{ marginBottom: 0 }}>
        <Celula icone="camera" quadro={sis.azul} titulo="Fotografar páginas"
          subtitulo="Livro físico: o texto é lido da foto" seta
          onPress={() => bib.adicionar(() => router.push('/fotos?origem=camera'))} />
        <Celula icone="photo.on.rectangle" quadro={sis.verde} titulo="Fotos da galeria"
          subtitulo="Páginas já fotografadas, na ordem que você tocar" seta
          onPress={() => bib.adicionar(() => router.push('/fotos?origem=galeria'))} />
        <Celula icone="doc" quadro={sis.laranja} titulo="Arquivo"
          subtitulo="PDF, EPUB, Word, TXT — do iPhone, iCloud, Drive, OneDrive ou Dropbox" seta
          onPress={() => bib.adicionar(() => {
            bib.escolherArquivos().catch((e) => { bib.setEnviando(null); Alert.alert('Não deu certo', fraseDoErro(e)); });
          }, true)} />
        <Celula icone="doc.on.clipboard" quadro={sis.indigo} titulo="Colar texto"
          subtitulo="Um artigo, um e-mail, qualquer texto" seta
          onPress={() => bib.adicionar(() => router.push('/adicionar?modo=texto'))} />
        <Celula icone="link" quadro={sis.ciano} titulo="Link"
          subtitulo="Página da web ou arquivo compartilhado" seta
          onPress={() => bib.adicionar(() => router.push('/adicionar?modo=link'))} />
      </Secao>
    </Folha>
  );
}

// ── Faixa «Enviando…» ─────────────────────────────────────────────────────
export function FaixaEnviando({ texto }: { texto: string | null }) {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  if (!texto) return null;
  return (
    <View style={estilos.faixa} accessibilityLiveRegion="polite">
      <ActivityIndicator color={ac} />
      <Text numberOfLines={2} style={estilos.faixaTexto}>{texto}</Text>
    </View>
  );
}

// ── Sem conexão / vazio ───────────────────────────────────────────────────
export function SemConexao({ bib }: { bib: Biblioteca }) {
  const c = useTema();
  const sis = useSistema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  return (
    <View style={estilos.vazio}>
      <Simbolo nome="wifi.slash" tamanho={48} cor={c.rotulo3} />
      <Text style={estilos.vazioTitulo}>Sem conexão</Text>
      <Text style={estilos.vazioTexto}>
        {bib.baixados.length
          ? 'Seus livros estão salvos no servidor. Os baixados abaixo tocam sem internet.'
          : 'Seus livros estão salvos no servidor — só a conexão falhou agora.'}
      </Text>
      {bib.baixados.length ? (
        <Secao titulo="Baixados neste iPhone" estilo={estilos.baixados}>
          {bib.baixados.map(m => (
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
      <Botao titulo="Tentar de novo" variante="cinza" tamanho="medio" icone="arrow.clockwise" onPress={bib.atualizar} />
    </View>
  );
}

export function Vazio({ aoAdicionar }: { aoAdicionar: () => void }) {
  const c = useTema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  return (
    <View style={estilos.vazio}>
      <Simbolo nome="books.vertical" tamanho={56} cor={c.rotulo3} />
      <Text style={estilos.vazioTitulo}>Sua biblioteca está vazia</Text>
      <Text style={estilos.vazioTexto}>
        Adicione um PDF, um livro digital, fotos das páginas de um livro físico, um texto ou um link.
      </Text>
      <Botao titulo="Adicionar" icone="plus" onPress={aoAdicionar} />
    </View>
  );
}

// ── Espera ────────────────────────────────────────────────────────────────
// 🚨 «Show something as soon as possible» — a forma do conteúdo diz «está
//    vindo, e vem assim»; a roda sozinha faz a tela parecer quebrada.
export function Esqueleto({ colunas = 3, heroi = false }: { colunas?: number; heroi?: boolean }) {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  return (
    <View accessibilityLabel="Carregando sua biblioteca">
      {heroi ? <View style={[estilos.osso, { height: 196, borderRadius: v.raioCartao, marginBottom: espaco.ar }]} /> : null}
      <View style={estilos.linhaEsqueleto}>
        {Array.from({ length: colunas }, (_, i) => (
          <View key={i} style={{ flex: 1 }}>
            <View style={[estilos.osso, { aspectRatio: 0.7, borderRadius: raio.capaGrafica }]} />
            <View style={[estilos.osso, { height: 13, marginTop: espaco.pequeno }]} />
            <View style={[estilos.osso, { height: 11, width: '55%', marginTop: espaco.micro }]} />
          </View>
        ))}
      </View>
    </View>
  );
}

// ── Cartão de livro (grade e fileira) ─────────────────────────────────────
export function CartaoLivro({ item, onPress, onOpcoes, largura }: {
  item: DocSummary; onPress: () => void; onOpcoes: () => void;
  /** Fixa a largura (fileira que rola de lado). Na grade, ocupa a coluna. */
  largura?: number;
}) {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const f = fracaoLida(item);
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
    // 🚨 `flex: 0` com largura vira `flex-basis: 0%` na web e zera o cartão:
    //    na fileira a largura é fixa e o flex simplesmente não entra.
    <View style={[estilos.cartao, largura != null ? { width: largura } : estilos.cartaoNaGrade]}>
      <Toque
        rotulo={rotulo}
        dica={!preparando && !falhou ? 'Toque e segure para renomear ou apagar' : undefined}
        onPress={onPress}
        onLongPress={onOpcoes}
        escala={0.97}
        alvoMinimo={false}
      >
        <Capa url={coverUrl(item.id)} titulo={item.title} autor={autorDe(item)} sem={!temCapaDeLivro(item)}
          mudo={preparando || falhou}>
          {preparando || falhou ? (
            <View style={estilos.capaEstado}>
              {preparando ? <ActivityIndicator color="#FFFFFF" />
                : <Simbolo nome="exclamationmark.triangle.fill" tamanho={24} cor="#FFFFFF" />}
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
          {/* Lido em parte: o fio de progresso no pé da capa, como no Livros. */}
          {comecou && !preparando && !falhou ? (
            <View style={estilos.capaFio}>
              <View style={[estilos.capaFioCheio, { width: `${Math.max(4, Math.round(f * 100))}%`, backgroundColor: v.acento2 }]} />
            </View>
          ) : null}
        </Capa>
      </Toque>

      <View style={estilos.cartaoRodape}>
        {/* O título também abre o livro (quem toca no nome espera abrir). Fica fora da
            árvore de acessibilidade: o botão é a capa, e o leitor de tela lê o texto como texto. */}
        <Pressable accessible={false} accessibilityLabel={item.title} onPress={onPress} onLongPress={onOpcoes}
          style={estilos.cartaoTextos}>
          <Text numberOfLines={2} style={[estilos.cartaoTitulo, estiloTitulo(v)]}>{item.title}</Text>
          <Text numberOfLines={1} style={[estilos.cartaoMeta, falhou && estilos.cartaoMetaErro]}>
            {falhou ? 'Não deu certo'
              : preparando ? 'Preparando'
              : acrescentando ? 'Acrescentando páginas'
              : comecou ? `${Math.round(f * 100)}% lido` : paginas(item.total_pages)}
          </Text>
        </Pressable>
        {/* O «…» da Apple Books: as opções à vista, sem depender do gesto. */}
        <Toque rotulo={`Opções de ${item.title}`} onPress={onOpcoes} escala={0.85} alvoMinimo={false}
          style={estilos.reticencias}>
          <Simbolo nome="ellipsis" tamanho={15} cor={c.rotulo2} peso="semibold" />
        </Toque>
      </View>
    </View>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  faixa: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.medio,
    backgroundColor: c.celula, borderRadius: raio.medio, padding: espaco.medio, marginBottom: espaco.padrao,
  },
  faixaTexto: { ...tipo.subtitulo, color: c.rotulo, flex: 1 },

  osso: { backgroundColor: c.preench, borderRadius: raio.pequeno, width: '100%' },
  linhaEsqueleto: { flexDirection: 'row', gap: espaco.medio },

  cartao: { minWidth: 0 },
  cartaoNaGrade: { flex: 1 },
  capaEstado: {
    ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center', justifyContent: 'center', gap: espaco.pequeno, padding: espaco.pequeno,
  },
  capaEstadoTexto: { ...tipo.legenda2, color: '#FFFFFF', textAlign: 'center' },
  capaEstadoBarra: { alignSelf: 'stretch', marginTop: espaco.micro },
  capaFio: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(0,0,0,0.28)' },
  capaFioCheio: { height: 4 },
  cartaoRodape: { flexDirection: 'row', alignItems: 'flex-start', marginTop: espaco.pequeno, gap: 2 },
  cartaoTextos: { flex: 1, minWidth: 0 },
  cartaoTitulo: { ...tipo.nota, fontWeight: '600', color: c.rotulo },
  cartaoMeta: { ...tipo.legenda, color: c.rotulo2, marginTop: 2 },
  cartaoMetaErro: { color: perigo },
  reticencias: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: -4 },

  vazio: { alignItems: 'center', paddingTop: espaco.heroi, paddingHorizontal: espaco.padrao, gap: espaco.medio },
  vazioTitulo: { ...tipo.titulo2, color: c.rotulo, textAlign: 'center', marginTop: espaco.pequeno },
  vazioTexto: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center', marginBottom: espaco.pequeno },
  baixados: { alignSelf: 'stretch', marginTop: espaco.padrao, marginBottom: espaco.padrao },
});
