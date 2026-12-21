// Barra de abas do iOS 26 — capsula de vidro flutuando sobre o conteudo, e a
// busca num circulo proprio a' direita (o «search tab» da Apple, como no
// Music, no Podcasts e no Livros).
//
// 🚨 Substitui o botao «+» flutuante que abria um menu em gota. Botao de acao
//    flutuante e' padrao do Android (Material); no iPhone a navegacao entre as
//    areas do app e' a barra de abas, e o «adicionar» mora no canto da barra
//    de cima da tela onde se adiciona.
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { tipo, espaco, useTema, useAcento } from '@/lib/theme';
import { Simbolo, type NomeSimbolo } from './Simbolo';
import { Toque } from './Toque';
import { Vidro, temVidro } from './Vidro';

const ALTURA = 62;

type Aba = { rota: string; titulo: string; icone: NomeSimbolo; iconeAtivo: NomeSimbolo };
const ABAS: Aba[] = [
  { rota: 'index', titulo: 'Biblioteca', icone: 'books.vertical', iconeAtivo: 'books.vertical.fill' },
  { rota: 'ajustes', titulo: 'Ajustes', icone: 'gearshape', iconeAtivo: 'gearshape.fill' },
];
const BUSCA = 'buscar';

/** Quanto o conteudo de uma aba precisa reservar embaixo para nao sumir sob a barra. */
export function useEspacoDaBarra(): number {
  const ins = useSafeAreaInsets();
  return ALTURA + Math.max(ins.bottom, espaco.padrao) + espaco.padrao;
}

export function BarraAbas({ state, navigation }: BottomTabBarProps) {
  const c = useTema();
  const ac = useAcento();
  const escuro = useColorScheme() === 'dark';
  const ins = useSafeAreaInsets();
  const atual = state.routes[state.index]?.name;

  const ir = (nome: string) => {
    const rota = state.routes.find(r => r.name === nome);
    if (!rota) return;
    const ev = navigation.emit({ type: 'tabPress', target: rota.key, canPreventDefault: true });
    if (atual !== nome && !ev.defaultPrevented) navigation.navigate(nome as never);
  };

  const recuo = escuro ? 'rgba(28,28,30,0.96)' : 'rgba(255,255,255,0.96)';
  // Sem Liquid Glass (iOS antigo, web de teste), a capsula some sobre uma
  // celula da mesma cor: o filete devolve a borda que o vidro desenharia.
  const borda = temVidro() ? null : { borderWidth: StyleSheet.hairlineWidth, borderColor: c.separador };

  return (
    <View
      style={[estilos.ancora, { bottom: Math.max(ins.bottom - 6, espaco.padrao) }]}
      pointerEvents="box-none"
    >
      <View style={[estilos.capsula, { shadowColor: c.sombra }, borda]}>
        <Vidro style={[StyleSheet.absoluteFill, estilos.recorte]} escuro={escuro} raio={ALTURA / 2} recuo={recuo} />
        {ABAS.map(a => {
          const ativa = atual === a.rota;
          return (
            <Toque
              key={a.rota}
              rotulo={a.titulo}
              papel="tab"
              selecionado={ativa}
              onPress={() => ir(a.rota)}
              escala={0.92}
              vibrar
              alvoMinimo={false}
              style={estilos.item}
            >
              <View style={[estilos.lente, ativa && { backgroundColor: c.preench }]}>
                <Simbolo nome={ativa ? a.iconeAtivo : a.icone} tamanho={24} cor={ativa ? ac : c.rotulo} />
                <Text numberOfLines={1} style={[estilos.itemTexto, { color: ativa ? ac : c.rotulo }]}>
                  {a.titulo}
                </Text>
              </View>
            </Toque>
          );
        })}
      </View>

      <Toque
        rotulo="Buscar"
        dica="Em todos os livros"
        papel="tab"
        selecionado={atual === BUSCA}
        onPress={() => ir(BUSCA)}
        escala={0.92}
        vibrar
        alvoMinimo={false}
        style={[estilos.busca, { shadowColor: c.sombra }, borda]}
      >
        <Vidro style={[StyleSheet.absoluteFill, estilos.recorte]} escuro={escuro} raio={ALTURA / 2} recuo={recuo} />
        <View style={[estilos.buscaLente, atual === BUSCA && { backgroundColor: c.preench }]}>
          <Simbolo nome="magnifyingglass" tamanho={22} cor={atual === BUSCA ? ac : c.rotulo} peso="medium" />
        </View>
      </Toque>
    </View>
  );
}

const estilos = StyleSheet.create({
  ancora: {
    position: 'absolute', left: espaco.padrao, right: espaco.padrao,
    flexDirection: 'row', alignItems: 'center', gap: espaco.medio,
  },
  capsula: {
    flex: 1, height: ALTURA, borderRadius: ALTURA / 2,
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6,
    shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.14, shadowRadius: 18, elevation: 10,
  },
  recorte: { borderRadius: ALTURA / 2, overflow: 'hidden' },
  item: { flex: 1, height: ALTURA, justifyContent: 'center' },
  lente: {
    height: ALTURA - 12, borderRadius: (ALTURA - 12) / 2,
    alignItems: 'center', justifyContent: 'center', gap: 1,
  },
  itemTexto: { ...tipo.legenda2, fontWeight: '600' },
  busca: {
    width: ALTURA, height: ALTURA, borderRadius: ALTURA / 2,
    alignItems: 'center', justifyContent: 'center',
    shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.14, shadowRadius: 18, elevation: 10,
  },
  buscaLente: {
    width: ALTURA - 12, height: ALTURA - 12, borderRadius: (ALTURA - 12) / 2,
    alignItems: 'center', justifyContent: 'center',
  },
});
