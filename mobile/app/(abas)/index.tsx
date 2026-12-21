// Início — a primeira aba.
//
// 21/12/2026 — o dono escolheu a direção «Vidro» e pediu o app como a Apple o
// faria. É o desenho do Início do Music e do Podcasts:
// · saudação pequena em cima, título grande, e o AVATAR da conta no canto do
//   título — é ali que mora «Ajustes» nos apps da Apple, não numa aba;
// · o que está sendo ouvido abre a tela, num cartão grande com o progresso e
//   o «tocar» à vista («Order content by relative importance»);
// · uma fileira de recentes que rola de lado, com «Ver tudo» para a Biblioteca.
// Tudo o que a tela antiga fazia continua: abrir, «…» do livro, adicionar,
// puxar para atualizar, sem conexão com os baixados, e o vazio.
import { useMemo } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { autorDe, coverUrl, estaLegivel, temCapaDeLivro, type DocSummary } from '@/lib/api';
import {
  tipo, espaco, raio, useTema, useVisual, corDaCapa, estiloTitulo, type Paleta, type Visual,
} from '@/lib/theme';
import { useEspacoDaBarra } from '@/lib/abas';
import {
  CantoDoTitulo, CartaoLivro, Esqueleto, FaixaEnviando, FolhaAdicionar, SemConexao, Vazio,
  emAndamento, fracaoLida, paginas, useBiblioteca, useEu,
} from '@/lib/biblioteca';
import { Toque, Progresso } from '@/components/Toque';
import { BarraTopo, Capa, Simbolo, TituloGrande, useRolagem, ALTURA_BARRA } from '@/components/ios';
import { Vidro } from '@/components/Vidro';

const LARGURA_RECENTE = 116;

function saudacao(nome?: string) {
  const h = new Date().getHours();
  const s = h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const primeiro = (nome || '').trim().split(/\s+/)[0];
  return primeiro ? `${s}, ${primeiro}` : s;
}

export default function Inicio() {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, v), [c, v]);
  const ins = useSafeAreaInsets();
  const espacoBarra = useEspacoDaBarra();
  const { y, onScroll } = useRolagem();
  const bib = useBiblioteca();
  const { data: eu } = useEu();

  const docs = bib.docs ?? [];
  const andamento = emAndamento(docs);
  const retomar = andamento[0];
  // Nada em andamento: o cartão grande oferece o mais novo que está pronto.
  const destaque = retomar ?? docs.find(d => estaLegivel(d) && !((d.current_chunk ?? 0) > 0));
  // O que está sendo preparado é novidade: vem primeiro. Depois, o último lido.
  const peso = (d: DocSummary) => (d.status === 'processando' || d.status === 'erro' || d.status === 'acrescentando' ? 1 : 0);
  const recentes = docs
    .filter(d => d.id !== destaque?.id)
    .map((d, i) => ({ d, i }))
    .sort((a, b) => peso(b.d) - peso(a.d)
      || String(b.d.last_read_at ?? '').localeCompare(String(a.d.last_read_at ?? ''))
      || a.i - b.i)
    .map(x => x.d)
    .slice(0, 12);

  const abrirAdicionar = () => bib.setAdicionarAberto(true);

  return (
    <View style={estilos.tela}>
      <Animated.ScrollView
        contentContainerStyle={[estilos.conteudo, { paddingTop: ins.top + ALTURA_BARRA, paddingBottom: espacoBarra }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl refreshing={bib.atualizando} onRefresh={bib.atualizar} tintColor={c.rotulo3}
            progressViewOffset={ins.top + ALTURA_BARRA} />
        }
      >
        <TituloGrande sobre={saudacao(eu?.name)} direita={<CantoDoTitulo aoAdicionar={abrirAdicionar} />}>
          Início
        </TituloGrande>

        <FaixaEnviando texto={bib.enviando} />

        {bib.isLoading && !bib.docs ? <Esqueleto heroi /> : null}
        {bib.erroDeRede && !docs.length ? <SemConexao bib={bib} /> : null}
        {!bib.isLoading && !bib.erroDeRede && !docs.length ? <Vazio aoAdicionar={abrirAdicionar} /> : null}

        {destaque ? (
          <Heroi item={destaque} comecado={!!retomar} onPress={() => bib.abrir(destaque)} />
        ) : null}

        {recentes.length ? (
          <View style={estilos.bloco}>
            <View style={estilos.blocoCabeca}>
              <Text style={[estilos.blocoTitulo, estiloTitulo(v)]} accessibilityRole="header">Recentes</Text>
              <Toque rotulo="Ver toda a biblioteca" onPress={() => router.navigate('/biblioteca')} escala={0.95}
                alvoMinimo={false} style={estilos.verTudo}>
                <Text style={estilos.verTudoTexto}>Ver tudo</Text>
                <Simbolo nome="chevron.right" tamanho={13} cor={v.acento} peso="semibold" />
              </Toque>
            </View>
            <FlatList
              horizontal
              data={recentes}
              keyExtractor={(d) => d.id}
              showsHorizontalScrollIndicator={false}
              style={estilos.fileira}
              contentContainerStyle={estilos.fileiraMiolo}
              renderItem={({ item }) => (
                <CartaoLivro item={item} largura={LARGURA_RECENTE}
                  onPress={() => bib.abrir(item)} onOpcoes={() => bib.opcoesDoLivro(item)} />
              )}
            />
          </View>
        ) : null}
      </Animated.ScrollView>

      <BarraTopo titulo="Início" rolagem={y} />
      <FolhaAdicionar bib={bib} />
    </View>
  );
}

// ── O cartão grande: o que está sendo ouvido ──────────────────────────────
// A cor sai do livro (a mesma da capa desenhada), com o «vidro» embaixo
// segurando o progresso e o tocar — a direção Vidro que o dono escolheu.
function Heroi({ item, comecado, onPress }: { item: DocSummary; comecado: boolean; onPress: () => void }) {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, v), [c, v]);
  const cor = corDaCapa(item.title, v.capa);
  const f = fracaoLida(item);
  const pct = Math.round(f * 100);
  const meta = comecado ? `${pct}% lido · ${paginas(item.total_pages)}` : paginas(item.total_pages);

  return (
    <Toque
      rotulo={`${comecado ? 'Continuar' : 'Começar a ouvir'} ${item.title}${comecado ? `, ${pct} por cento lido` : ''}`}
      onPress={onPress}
      escala={0.98}
      vibrar
      alvoMinimo={false}
      style={[estilos.heroi, { shadowColor: cor.fundo }]}
    >
      <LinearGradient colors={[cor.fundo, escurecer(cor.fundo, 0.28)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFill, { borderRadius: v.raioCartao }]} />
      <View pointerEvents="none" style={[estilos.heroiCirculo, { backgroundColor: cor.enfeite }]} />
      <View pointerEvents="none" style={estilos.heroiCirculo2} />

      <View style={estilos.heroiTopo}>
        <Capa url={coverUrl(item.id)} titulo={item.title} autor={autorDe(item)} largura={78}
          sem={!temCapaDeLivro(item)} estilo={estilos.heroiCapa} />
        <View style={estilos.heroiTextos}>
          <Text style={[estilos.heroiRotulo, { color: cor.texto }]}>
            {comecado ? 'Continuar ouvindo' : 'Comece a ouvir'}
          </Text>
          <Text numberOfLines={3} style={[estilos.heroiTitulo, { color: cor.texto }, estiloTitulo(v)]}>{item.title}</Text>
          {autorDe(item) ? <Text numberOfLines={1} style={[estilos.heroiMeta, { color: cor.texto }]}>{autorDe(item)}</Text> : null}
        </View>
      </View>

      {/* A placa de vidro: progresso e o tocar. */}
      <View style={estilos.placa}>
        <Vidro style={[StyleSheet.absoluteFill, { borderRadius: raio.pilula, overflow: 'hidden' }]}
          escuro={false} raio={30} recuo="rgba(255,255,255,0.20)" />
        <View style={estilos.placaMiolo}>
          <View style={estilos.placaTextos}>
            <Text numberOfLines={1} style={[estilos.placaMeta, { color: cor.texto }]}>{meta}</Text>
            <View style={estilos.placaBarra}>
              <Progresso fracao={comecado ? f : 0} cor={cor.texto} fundo="rgba(255,255,255,0.28)" altura={4} />
            </View>
          </View>
          <View style={[estilos.tocar, { backgroundColor: cor.texto }]}>
            <Simbolo nome="play.fill" tamanho={18} cor={cor.fundo} />
          </View>
        </View>
      </View>
    </Toque>
  );
}

function escurecer(hex: string, quanto: number): string {
  const h = hex.replace('#', '');
  const ch = (i: number) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - quanto));
  return `rgb(${ch(0)},${ch(2)},${ch(4)})`;
}

const criarEstilos = (c: Paleta, v: Visual) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  conteudo: { paddingHorizontal: espaco.padrao },

  bloco: { marginTop: espaco.secao },
  blocoCabeca: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: espaco.medio },
  blocoTitulo: { ...tipo.titulo3, fontWeight: '700', color: c.rotulo },
  verTudo: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: espaco.micro },
  verTudoTexto: { ...tipo.chamada, color: v.acento },
  fileira: { marginHorizontal: -espaco.padrao },
  fileiraMiolo: { paddingHorizontal: espaco.padrao, gap: espaco.medio },

  heroi: {
    borderRadius: v.raioCartao, padding: espaco.padrao, minHeight: 208, justifyContent: 'space-between',
    overflow: 'hidden', gap: espaco.padrao,
    shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.28, shadowRadius: 22, elevation: 8,
  },
  heroiCirculo: {
    position: 'absolute', width: 240, height: 240, borderRadius: 120, top: -110, right: -70, opacity: 0.35,
  },
  heroiCirculo2: {
    position: 'absolute', width: 120, height: 120, borderRadius: 60, bottom: 30, right: 40,
    backgroundColor: '#FFFFFF', opacity: 0.08,
  },
  heroiTopo: { flexDirection: 'row', gap: espaco.padrao, alignItems: 'flex-start' },
  heroiCapa: { shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 } },
  heroiTextos: { flex: 1, minWidth: 0, paddingTop: 2 },
  // Branco CHEIO no texto pequeno: a 80% caía abaixo de 4,5:1 sobre as capas (medido).
  heroiRotulo: { ...tipo.legenda, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 },
  heroiTitulo: { ...tipo.titulo3, fontWeight: '700', marginTop: espaco.micro },
  heroiMeta: { ...tipo.subtitulo, marginTop: 2 },

  placa: {
    borderRadius: raio.pilula, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.35)',
  },
  placaMiolo: { flexDirection: 'row', alignItems: 'center', gap: espaco.medio, paddingLeft: 18, padding: 6 },
  placaTextos: { flex: 1, minWidth: 0 },
  placaMeta: { ...tipo.nota, fontWeight: '600' },
  placaBarra: { marginTop: 6 },
  tocar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', paddingLeft: 2 },
});
