// SF Symbols — os icones do proprio iOS.
//
// No iPhone o glifo vem do sistema (`expo-symbols` -> `UIImage(systemName:)`):
// acompanha o peso do texto, o Dynamic Type e o desenho de cada versao do iOS.
// Fora do iOS (a web de teste, o Android) o mesmo nome cai num desenho SVG
// aproximado, para a tela nunca ficar com um buraco no lugar do icone.
//
// 🚨 O nome e' tipado pela lista oficial de simbolos: escrever um nome que nao
//    existe da' erro no `tsc`, nao um quadrado vazio no aparelho.
import { Platform, type StyleProp, type ViewStyle } from 'react-native';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import Svg, { Circle, Path } from 'react-native-svg';

export type NomeSimbolo = SymbolViewProps['name'];
type Peso = 'regular' | 'medium' | 'semibold' | 'bold';

const TRACO: Record<Peso, number> = { regular: 1.7, medium: 1.9, semibold: 2.2, bold: 2.5 };

type Desenho = (cor: string, t: number) => React.ReactNode;

const S = (d: string): Desenho => (cor, t) => (
  <Path d={d} fill="none" stroke={cor} strokeWidth={t} strokeLinecap="round" strokeLinejoin="round" />
);
const F = (d: string): Desenho => (cor) => <Path d={d} fill={cor} />;

const PULAR_TRAS = 'M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z';
const PULAR_FRENTE = 'M12 5V2l5 4-5 4V7a5 5 0 1 0 5 5h2a7 7 0 1 1-7-7z';
const DOC = 'M6 2.5h8l4 4V21.5H6z M14 2.5v4h4';

// Recuo SVG por nome. So' os simbolos que o app usa.
const DESENHOS: Partial<Record<NomeSimbolo, Desenho>> = {
  plus: S('M12 5v14M5 12h14'),
  xmark: S('M6.5 6.5l11 11M17.5 6.5l-11 11'),
  house: S('M3.5 11 12 4l8.5 7 M6 9.5V20h4.5v-5.5h3V20H18V9.5'),
  'house.fill': F('M12 3.2 2.6 11h2.9v9.5h5v-5.8h3v5.8h5V11h2.9z'),
  'person.fill': F('M12 12a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4z M3.8 20.5c.6-4 4-6.6 8.2-6.6s7.6 2.6 8.2 6.6z'),
  'chevron.left': S('M15 5l-7 7 7 7'),
  'chevron.right': S('M9 5l7 7-7 7'),
  'chevron.down': S('M5 9l7 7 7-7'),
  'chevron.up.chevron.down': S('M8 9l4-4 4 4M8 15l4 4 4-4'),
  ellipsis: (cor) => (<>
    <Circle cx={5} cy={12} r={1.7} fill={cor} /><Circle cx={12} cy={12} r={1.7} fill={cor} />
    <Circle cx={19} cy={12} r={1.7} fill={cor} />
  </>),
  'list.bullet': (cor, t) => (<>
    {S('M9 6h11M9 12h11M9 18h11')(cor, t)}
    <Circle cx={4.5} cy={6} r={1.3} fill={cor} /><Circle cx={4.5} cy={12} r={1.3} fill={cor} />
    <Circle cx={4.5} cy={18} r={1.3} fill={cor} />
  </>),
  magnifyingglass: (cor, t) => (<>
    <Circle cx={10.5} cy={10.5} r={6.5} fill="none" stroke={cor} strokeWidth={t} />
    {S('M15.5 15.5 21 21')(cor, t)}
  </>),
  gearshape: (cor, t) => (<>
    <Circle cx={12} cy={12} r={3} fill="none" stroke={cor} strokeWidth={t} />
    {S('M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1')(cor, t)}
    <Circle cx={12} cy={12} r={6.5} fill="none" stroke={cor} strokeWidth={t} />
  </>),
  'gearshape.fill': (cor, t) => (<>
    <Circle cx={12} cy={12} r={7} fill={cor} />
    {S('M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1')(cor, t + 0.6)}
    <Circle cx={12} cy={12} r={2.6} fill="#FFFFFF" />
  </>),
  'books.vertical': S('M4 4h4v16H4z M10 4h4v16h-4z M16.2 5.2l3.6-1 3.4 14.8-3.6 1z'),
  'books.vertical.fill': F('M4 4h4v16H4z M10 4h4v16h-4z M16.2 5.2l3.6-1 3.4 14.8-3.6 1z'),
  'play.fill': F('M7 4.5 20 12 7 19.5z'),
  'pause.fill': F('M6 4h4v16H6z M14 4h4v16h-4z'),
  'stop.fill': F('M6 6h12v12H6z'),
  'gobackward.10': F(PULAR_TRAS),
  'goforward.10': F(PULAR_FRENTE),
  'gobackward.15': F(PULAR_TRAS),
  'goforward.15': F(PULAR_FRENTE),
  'moon.zzz': S('M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'),
  'moon.zzz.fill': F('M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'),
  'person.wave.2': (cor, t) => (<>
    <Circle cx={12} cy={8} r={3.5} fill="none" stroke={cor} strokeWidth={t} />
    {S('M5.5 20a6.5 6.5 0 0 1 13 0M3 5.5a7 7 0 0 0 0 7M21 5.5a7 7 0 0 1 0 7')(cor, t)}
  </>),
  'speaker.wave.2': S('M4 9h4l5-4v14l-5-4H4z M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11'),
  camera: (cor, t) => (<>
    {S('M3 8h4l2-3h6l2 3h4v11H3z')(cor, t)}
    <Circle cx={12} cy={13} r={3.5} fill="none" stroke={cor} strokeWidth={t} />
  </>),
  'photo.on.rectangle': S('M7 4h14v11 M3 8h14v12H3z M3 17l4-4 4 4 3-3 3 3'),
  doc: S(DOC),
  'doc.text': S(`${DOC} M9 12h6M9 16h6`),
  'doc.badge.plus': S(`${DOC} M12 11v7M8.5 14.5h7`),
  'doc.on.clipboard': S('M8 3h8v3H8z M6 5H4v16h16V5h-2 M8 11h8M8 15h6'),
  link: S('M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1'),
  bookmark: S('M6 3h12v18l-6-4-6 4z'),
  'bookmark.fill': F('M6 3h12v18l-6-4-6 4z'),
  sparkles: (cor) => (<>
    <Path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z" fill={cor} />
    <Path d="M19 14l.8 2.2 2.2.8-2.2.8L19 20l-.8-2.2-2.2-.8 2.2-.8z" fill={cor} />
  </>),
  'arrow.down.circle': (cor, t) => (<>
    <Circle cx={12} cy={12} r={9} fill="none" stroke={cor} strokeWidth={t} />
    {S('M12 7v9M8 12.5l4 4 4-4')(cor, t)}
  </>),
  'arrow.down.circle.fill': (cor) => (<>
    <Circle cx={12} cy={12} r={10} fill={cor} />
    {S('M12 7v9M8 12.5l4 4 4-4')('#FFFFFF', 2.2)}
  </>),
  checkmark: S('M5 12.5l4.5 4.5L19 7'),
  'checkmark.circle.fill': (cor) => (<>
    <Circle cx={12} cy={12} r={10} fill={cor} />
    {S('M7.5 12.5l3 3 6-6.5')('#FFFFFF', 2.4)}
  </>),
  'xmark.circle.fill': (cor) => (<>
    <Circle cx={12} cy={12} r={10} fill={cor} />
    {S('M8.5 8.5l7 7M15.5 8.5l-7 7')('#FFFFFF', 2.4)}
  </>),
  circle: (cor, t) => <Circle cx={12} cy={12} r={9.5} fill="none" stroke={cor} strokeWidth={t} />,
  'rectangle.portrait.and.arrow.right': S('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5M21 12H9'),
  trash: S('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'),
  pencil: S('M4 20l4-1 11-11-3-3L5 16z'),
  'arrow.clockwise': S('M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5'),
  'exclamationmark.triangle.fill': (cor) => (<>
    <Path d="M12 3 2 20.5h20z" fill={cor} />
    {S('M12 9.5v5M12 17.5v.3')('#FFFFFF', 2.2)}
  </>),
  'wifi.slash': S('M3 3l18 18 M5 9.5a10 10 0 0 1 4-2.2 M19 9.5a10 10 0 0 0-5.5-2.4 M8.3 13a5.5 5.5 0 0 1 3.7-1.5 M12 18h.01'),
  'questionmark.bubble': S('M4 4.5h16v11.5H10l-5 4v-4H4z M9.8 8.5a2.3 2.3 0 1 1 3.2 2.1c-.7.3-1 .8-1 1.4 M12 14.2v.1'),
  checklist: S('M11 6h9M11 12h9M11 18h9 M3.5 6l1.5 1.5L8 4.5 M3.5 12l1.5 1.5L8 10.5 M3.5 18l1.5 1.5L8 16.5'),
  headphones: S('M4 15v-3a8 8 0 0 1 16 0v3 M4 14h3v6H4z M17 14h3v6h-3z'),
  'person.crop.circle.fill': (cor) => (<>
    <Circle cx={12} cy={12} r={10} fill={cor} />
    <Circle cx={12} cy={9.5} r={3.5} fill="#FFFFFF" />
    <Path d="M5.5 18.5a7.5 5 0 0 1 13 0" fill="#FFFFFF" />
  </>),
  'arrow.up': S('M12 19V5M5.5 11.5 12 5l6.5 6.5'),
  'arrow.up.circle.fill': (cor) => (<>
    <Circle cx={12} cy={12} r={10} fill={cor} />
    {S('M12 17V7.5M7.5 11.5 12 7l4.5 4.5')('#FFFFFF', 2.4)}
  </>),
  book: S('M3 5h6a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3z M21 5h-6a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z'),
  'book.fill': F('M3 5h6a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3z M21 5h-6a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z'),
  'info.circle': (cor, t) => (<>
    <Circle cx={12} cy={12} r={9} fill="none" stroke={cor} strokeWidth={t} />
    {S('M12 11v6M12 7.6v.2')(cor, t)}
  </>),
  'circle.lefthalf.filled': (cor, t) => (<>
    <Circle cx={12} cy={12} r={9} fill="none" stroke={cor} strokeWidth={t} />
    <Path d="M12 3a9 9 0 0 0 0 18z" fill={cor} />
  </>),
  'text.alignleft': S('M4 6h16M4 10h10M4 14h16M4 18h10'),
  'textformat.size': S('M3 18l5-12 5 12M4.5 14.5h7 M14 18l3.5-8 3.5 8M15 15.5h5'),
  'rectangle.stack': S('M4 9h16v11H4z M6 6h12M8 3h8'),
  'square.and.arrow.down': S('M12 3v12M8 11l4 4 4-4 M5 14v6h14v-6'),
  'clock': (cor, t) => (<>
    <Circle cx={12} cy={12} r={9} fill="none" stroke={cor} strokeWidth={t} />
    {S('M12 7v5l3 2')(cor, t)}
  </>),
  'globe': (cor, t) => (<>
    <Circle cx={12} cy={12} r={9} fill="none" stroke={cor} strokeWidth={t} />
    {S('M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18')(cor, t)}
  </>),
};

export function Simbolo({
  nome, tamanho = 22, cor, peso = 'regular', estilo, multicor = false,
}: {
  nome: NomeSimbolo;
  tamanho?: number;
  cor: string;
  peso?: Peso;
  estilo?: StyleProp<ViewStyle>;
  /** Hierarquico: a parte secundaria do glifo sai mais clara (iOS). */
  multicor?: boolean;
}) {
  const desenho = DESENHOS[nome];
  const recuo = (
    <Svg width={tamanho} height={tamanho} viewBox="0 0 24 24" style={estilo as any}>
      {desenho ? desenho(cor, TRACO[peso]) : <Circle cx={12} cy={12} r={4} fill={cor} />}
    </Svg>
  );
  if (Platform.OS !== 'ios') return recuo;
  return (
    <SymbolView
      name={nome}
      size={tamanho}
      tintColor={cor}
      weight={peso}
      type={multicor ? 'hierarchical' : 'monochrome'}
      resizeMode="scaleAspectFit"
      fallback={recuo}
      style={estilo}
    />
  );
}

// Para quem precisa saber se um nome tem desenho de recuo (teste).
export const temRecuo = (nome: NomeSimbolo) => !!DESENHOS[nome];
