// Buscar — em todos os livros de uma vez.
//
// 🚨 O servidor tem `GET /api/documents/{id}/search` desde sempre, com trecho
//    e contexto dos dois lados, e o app NUNCA o chamou. Apareceu ao comparar o
//    que a API oferece com o que o app consome: 5 endpoints ociosos, e este
//    era o de maior valor num leitor.
//
// A busca e' por LIVRO no servidor; aqui ela vai a todos em paralelo e junta.
// Com tres livros isso e' instantaneo; se a biblioteca crescer muito, o certo
// e' um endpoint de busca global — nao mais paralelismo daqui.
//
// 21/12/2026 — virou ABA (o «search tab» do iOS 26, o circulo a' direita da
// barra de abas). Campo de busca do iOS e os achados agrupados POR LIVRO, com
// o termo destacado dentro do trecho.
//
// 21/12/2026 — o termo achado e o cursor do campo saem na cor do TEMA (lilas
// no Vidro, terracota no Papel, ambar na Noite); o titulo do vazio usa a
// serifa no Papel.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { listDocuments, buscarNoLivro, type Achado, type DocSummary } from '@/lib/api';
import {
  tipo, espaco, raio, useTema, useVisual, acentoSuave, estiloTitulo, type Paleta, type Visual,
} from '@/lib/theme';
import { useEspacoDaBarra } from '@/lib/abas';
import {
  BarraTopo, Celula, Secao, Simbolo, TituloGrande, useRolagem, ALTURA_BARRA,
} from '@/components/ios';

type Linha = Achado & { docId: string; titulo: string };
type Grupo = { docId: string; titulo: string; achados: Linha[] };

export default function Buscar() {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, v), [c, v]);
  const ins = useSafeAreaInsets();
  const espacoBarra = useEspacoDaBarra();
  const { y, onScroll } = useRolagem();

  const [termo, setTermo] = useState('');

  // A aba não remonta: o `autoFocus` só valia na 1ª visita. Toda volta à busca
  // com o campo vazio já abre o teclado (com resultado na tela, não atrapalha).
  const campoRef = useRef<TextInput>(null);
  const termoRef = useRef('');
  termoRef.current = termo;
  useFocusEffect(useCallback(() => {
    if (termoRef.current) return;
    const t = setTimeout(() => campoRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, []));
  const [buscando, setBuscando] = useState(false);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [jaBuscou, setJaBuscou] = useState(false);
  const relogio = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data: livros } = useQuery({ queryKey: ['documents'], queryFn: listDocuments });

  // 🚨 Espera o dedo parar. Buscar a cada tecla seria uma chamada por letra —
  //    a mesma regra de «nada que renderiza por linha chama a API».
  useEffect(() => {
    if (relogio.current) clearTimeout(relogio.current);
    const q = termo.trim();
    if (q.length < 2) { setLinhas([]); setJaBuscou(false); return; }
    relogio.current = setTimeout(async () => {
      setBuscando(true);
      try {
        const lotes = await Promise.all(
          (livros ?? []).map(async (d: DocSummary) => {
            try {
              const r = await buscarNoLivro(d.id, q);
              return r.map(x => ({ ...x, docId: d.id, titulo: d.title }));
            } catch { return [] as Linha[]; }
          }),
        );
        setLinhas(lotes.flat());
      } finally {
        setBuscando(false);
        setJaBuscou(true);
      }
    }, 320);
    return () => { if (relogio.current) clearTimeout(relogio.current); };
  }, [termo, livros]);

  const abrir = (l: Linha) => {
    Keyboard.dismiss();
    router.push(`/reader/${l.docId}?trecho=${l.chunk_index}` as any);
  };

  // Um grupo por livro, na ordem em que os livros vieram.
  const grupos = useMemo(() => {
    const g: Grupo[] = [];
    for (const l of linhas) {
      let atual = g.find(x => x.docId === l.docId);
      if (!atual) { atual = { docId: l.docId, titulo: l.titulo, achados: [] }; g.push(atual); }
      atual.achados.push(l);
    }
    return g;
  }, [linhas]);

  const q = termo.trim();

  return (
    <View style={estilos.tela}>
      <Animated.FlatList
        data={grupos}
        keyExtractor={(g) => g.docId}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[estilos.lista, { paddingTop: ins.top + ALTURA_BARRA, paddingBottom: espacoBarra }]}
        ListHeaderComponent={
          <View>
            <TituloGrande>Buscar</TituloGrande>
            <View style={estilos.campoCaixa}>
              <Simbolo nome="magnifyingglass" tamanho={17} cor={c.rotulo2} peso="medium" />
              <TextInput
                ref={campoRef}
                value={termo}
                onChangeText={setTermo}
                placeholder="Uma palavra ou frase do livro"
                placeholderTextColor={c.rotulo2}
                autoCorrect={false}
                returnKeyType="search"
                clearButtonMode="never"
                selectionColor={v.acento}
                accessibilityLabel="O que procurar nos livros"
                style={estilos.campo}
              />
              {buscando ? <ActivityIndicator color={v.acento} size="small" />
                : termo ? (
                  // 17 de desenho + 14 de folga de cada lado = 45 de alvo
                  <Pressable onPress={() => setTermo('')} hitSlop={14}
                    accessibilityRole="button" accessibilityLabel="Limpar a busca">
                    <Simbolo nome="xmark.circle.fill" tamanho={17} cor={c.rotulo3} />
                  </Pressable>
                ) : null}
            </View>
            {linhas.length ? (
              <Text style={estilos.contagem}>
                {linhas.length} {linhas.length === 1 ? 'trecho' : 'trechos'}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          q.length < 2 ? (
            <Vazio simbolo="magnifyingglass" titulo="Buscar nos livros" texto="Digite pelo menos duas letras." />
          ) : buscando ? null : jaBuscou ? (
            <Vazio simbolo="doc.text" titulo="Nada encontrado" texto={`Nenhum dos seus livros tem «${q}».`} />
          ) : null
        }
        renderItem={({ item: g }) => (
          <Secao titulo={g.titulo}>
            {g.achados.map((item, i) => (
              <Celula
                key={`${item.chunk_index}-${i}`}
                titulo={`Página ${item.page}`}
                rotulo={`${item.titulo}, página ${item.page}: ${item.snippet}`}
                seta
                onPress={() => abrir(item)}
              >
                <Trecho texto={item.snippet} termo={q} estilo={estilos.trecho} marca={estilos.marca} />
              </Celula>
            ))}
          </Secao>
        )}
      />

      <BarraTopo titulo="Buscar" rolagem={y} />
    </View>
  );
}

// O termo destacado dentro do trecho, sem diferenciar maiuscula de minuscula.
function Trecho({ texto, termo, estilo, marca }: {
  texto: string; termo: string; estilo: any; marca: any;
}) {
  const partes = useMemo(() => {
    if (termo.length < 2) return [{ t: texto, achou: false }];
    const alvo = termo.toLocaleLowerCase('pt-BR');
    const baixo = texto.toLocaleLowerCase('pt-BR');
    const saida: Array<{ t: string; achou: boolean }> = [];
    let i = 0;
    // 🚨 So' corta pelo indice quando a caixa baixa nao muda o tamanho do texto;
    //    senao os indices do texto original e do baixado desencontram.
    if (baixo.length !== texto.length) return [{ t: texto, achou: false }];
    while (i < texto.length) {
      const k = baixo.indexOf(alvo, i);
      if (k < 0) { saida.push({ t: texto.slice(i), achou: false }); break; }
      if (k > i) saida.push({ t: texto.slice(i, k), achou: false });
      saida.push({ t: texto.slice(k, k + alvo.length), achou: true });
      i = k + alvo.length;
    }
    return saida;
  }, [texto, termo]);
  return (
    <Text numberOfLines={3} style={estilo}>
      {partes.map((p, i) => (p.achou ? <Text key={i} style={marca}>{p.t}</Text> : p.t))}
    </Text>
  );
}

function Vazio({ simbolo, titulo, texto }: {
  simbolo: 'magnifyingglass' | 'doc.text'; titulo: string; texto: string;
}) {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c, v), [c, v]);
  return (
    <View style={estilos.vazio}>
      <Simbolo nome={simbolo} tamanho={48} cor={c.rotulo3} />
      <Text style={estilos.vazioTitulo}>{titulo}</Text>
      <Text style={estilos.vazioTexto}>{texto}</Text>
    </View>
  );
}

const criarEstilos = (c: Paleta, v: Visual) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  lista: { paddingHorizontal: espaco.padrao },

  // O campo de busca do iOS: capsula cinza, lupa a' esquerda, ✕ para limpar.
  campoCaixa: {
    flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno,
    marginBottom: espaco.ar,
    paddingHorizontal: espaco.medio,
    minHeight: 44, borderRadius: raio.pilula,
    backgroundColor: c.preench,
  },
  // 🚨 17pt: o corpo do iOS. Campo de busca menor que isso obriga a apertar os
  //    olhos justamente onde se digita devagar.
  campo: { ...tipo.corpo, flex: 1, color: c.rotulo, paddingVertical: espaco.pequeno },

  contagem: { ...tipo.nota, color: c.rotulo2, marginTop: -espaco.padrao, marginBottom: espaco.ar },

  trecho: { ...tipo.subtitulo, color: c.rotulo2, marginTop: 2 },
  // O achado na cor do tema, sobre um fundo bem leve dela: le como marca-texto.
  marca: { color: v.acento, fontWeight: '700', backgroundColor: acentoSuave(v.acento, 0.14) },

  vazio: { alignItems: 'center', paddingTop: espaco.secao, paddingHorizontal: espaco.padrao, gap: espaco.medio },
  vazioTitulo: {
    ...tipo.titulo2, ...estiloTitulo(v), color: c.rotulo, textAlign: 'center', marginTop: espaco.pequeno,
  },
  vazioTexto: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center' },
});
