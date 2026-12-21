// Biblioteca — tudo o que você adicionou, em grade.
//
// 21/12/2026 — nasceu da tela única de antes (que agora é o Início). Desenho
// do Livros e do Music: título grande com o avatar da conta no canto, filtros
// em pílula logo abaixo (como as «Coleções» do Livros) e a grade de capas.
// Os filtros só aparecem quando há o que separar: um filtro que devolve a
// mesma lista é ruído.
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { DocSummary } from '@/lib/api';
import { tipo, espaco, raio, useTema, type Paleta } from '@/lib/theme';
import { useEspacoDaBarra } from '@/lib/abas';
import {
  CantoDoTitulo, CartaoLivro, Esqueleto, FaixaEnviando, FolhaAdicionar, SemConexao, Vazio,
  emAndamento, useBiblioteca,
} from '@/lib/biblioteca';
import { Toque } from '@/components/Toque';
import { BarraTopo, TituloGrande, useRolagem, ALTURA_BARRA } from '@/components/ios';

const COLUNAS = 3;

type Filtro = { chave: string; titulo: string; passa: (d: DocSummary, lendo: Set<string>) => boolean };
const FILTROS: Filtro[] = [
  { chave: 'tudo', titulo: 'Tudo', passa: () => true },
  { chave: 'lendo', titulo: 'Ouvindo', passa: (d, lendo) => lendo.has(d.id) },
  { chave: 'livros', titulo: 'Livros e PDFs',
    passa: (d) => !d.origem || ['pdf', 'epub', 'docx', 'pdf_escaneado'].includes(d.origem) },
  { chave: 'fotos', titulo: 'Fotos de páginas', passa: (d) => d.origem === 'foto' },
  { chave: 'textos', titulo: 'Textos e links', passa: (d) => d.origem === 'web' || d.origem === 'texto' },
];

export default function Biblioteca() {
  const c = useTema();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const ins = useSafeAreaInsets();
  const espacoBarra = useEspacoDaBarra();
  const { y, onScroll } = useRolagem();
  const bib = useBiblioteca();
  const [filtro, setFiltro] = useState('tudo');

  const docs = bib.docs ?? [];
  const lendo = new Set(emAndamento(docs).map(d => d.id));
  // Só os filtros que separam alguma coisa (e nunca um igual ao «Tudo»).
  const visiveis = FILTROS.filter(f => {
    if (f.chave === 'tudo') return true;
    const n = docs.filter(d => f.passa(d, lendo)).length;
    return n > 0 && n < docs.length;
  });
  const ativo = visiveis.find(f => f.chave === filtro) ?? FILTROS[0];
  const lista = docs.filter(d => ativo.passa(d, lendo));

  // Grade de 3: completa a última linha com vazios, senão a capa estica.
  const linhas: Array<Array<DocSummary | null>> = [];
  for (let i = 0; i < lista.length; i += COLUNAS) {
    const l: Array<DocSummary | null> = lista.slice(i, i + COLUNAS);
    while (l.length < COLUNAS) l.push(null);
    linhas.push(l);
  }

  const abrirAdicionar = () => bib.setAdicionarAberto(true);

  return (
    <View style={estilos.tela}>
      <Animated.FlatList
        data={linhas}
        keyExtractor={(l) => l.map(d => d?.id ?? '-').join('|')}
        contentContainerStyle={[estilos.conteudo, { paddingTop: ins.top + ALTURA_BARRA, paddingBottom: espacoBarra }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl refreshing={bib.atualizando} onRefresh={bib.atualizar} tintColor={c.rotulo3}
            progressViewOffset={ins.top + ALTURA_BARRA} />
        }
        ListHeaderComponent={
          <View>
            <TituloGrande direita={<CantoDoTitulo aoAdicionar={abrirAdicionar} />}>Biblioteca</TituloGrande>
            <FaixaEnviando texto={bib.enviando} />
            {visiveis.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}
                style={estilos.filtros} contentContainerStyle={estilos.filtrosMiolo}>
                {visiveis.map(f => {
                  const sel = f.chave === ativo.chave;
                  return (
                    <Toque key={f.chave} rotulo={f.titulo} papel="tab" selecionado={sel}
                      onPress={() => setFiltro(f.chave)} escala={0.95} vibrar alvoMinimo={false}
                      style={[estilos.pilula, sel && { backgroundColor: c.rotulo }]}>
                      <Text style={[estilos.pilulaTexto, { color: sel ? c.fundo : c.rotulo }]}>{f.titulo}</Text>
                    </Toque>
                  );
                })}
              </ScrollView>
            ) : null}
            {bib.isLoading && !bib.docs ? <Esqueleto /> : null}
          </View>
        }
        ListEmptyComponent={
          bib.erroDeRede ? <SemConexao bib={bib} />
            : !bib.isLoading && !docs.length ? <Vazio aoAdicionar={abrirAdicionar} />
            : null
        }
        renderItem={({ item: linha }) => (
          <View style={estilos.linha}>
            {linha.map((d, i) => d ? (
              <CartaoLivro key={d.id} item={d} onPress={() => bib.abrir(d)} onOpcoes={() => bib.opcoesDoLivro(d)} />
            ) : <View key={`vazio-${i}`} style={estilos.lacuna} />)}
          </View>
        )}
      />

      <BarraTopo titulo="Biblioteca" rolagem={y} />
      <FolhaAdicionar bib={bib} />
    </View>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  conteudo: { paddingHorizontal: espaco.padrao },
  linha: { flexDirection: 'row', gap: espaco.medio, marginBottom: espaco.ar },
  lacuna: { flex: 1 },

  filtros: { marginHorizontal: -espaco.padrao, marginBottom: espaco.ar },
  filtrosMiolo: { paddingHorizontal: espaco.padrao, gap: espaco.pequeno },
  pilula: {
    height: 34, paddingHorizontal: 14, borderRadius: raio.pilula,
    backgroundColor: c.preench, alignItems: 'center', justifyContent: 'center',
  },
  pilulaTexto: { ...tipo.subtitulo, fontWeight: '600' },
});
