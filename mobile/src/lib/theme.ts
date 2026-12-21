// Tokens do app — as cores, o tipo e o espaco do iOS.
//
// 🚨 21/12/2026: o app vestia a paleta da WEB (os cinzas azulados do Tailwind:
//    #64748B, #94A3B8, #F1F5F9, #E2E8F0, #FAFBFC). E' o que fazia o app «parecer
//    site»: o iPhone pinta com cinza NEUTRO (#F2F2F7, #8E8E93, #C6C6C8). Agora
//    os valores sao os da Apple, por nome da Apple, e os nomes antigos (`ink`,
//    `slate`, `snow`…) apontam para eles — tela que ainda usa o nome antigo
//    muda de cor sem precisar ser reescrita.
//
// 🚨 A unica troca deliberada contra a Apple: o `secondaryLabel` dela da'
//    3,4:1 sobre branco e reprova no contraste de texto (4,5:1). Usamos o cinza
//    de CONTRASTE AUMENTADO da propria Apple (#6C6C70 = 5,0:1). Continua sendo
//    um cinza do iOS; so' e' o que ela mostra para quem pede mais contraste.
import { useTemaAtivo, type Tema } from './aparencia';

// 🚨 21/12/2026 — TRÊS temas (Vidro, Papel, Noite), escolhidos na Conta. Cada
//    paleta tem os MESMOS nomes, então toda tela que lê `useTema()` troca de
//    roupa sem saber qual tema é. O que muda além da cor (acento, serifa, estilo
//    de capa, realce da frase) vem de `useVisual()`.

// ── VIDRO (padrão): claro, lilás, controles de vidro sobre cor viva ────────
export const colors = {
  fundo: '#F6F5FA',
  fundoSimples: '#FFFFFF',
  celula: '#FFFFFF',
  celula2: '#F0EEF6',
  rotulo: '#15131F',
  rotulo2: '#5E5A6E',          // 6,6:1 sobre branco
  rotulo3: '#8E8A9E',          // SO' glifo, placeholder e legenda pequena
  seta: '#C4C0D2',
  separador: '#E4E1EE',
  preench: 'rgba(110,100,150,0.10)',
  preench2: 'rgba(110,100,150,0.18)',
  realce: '#ECE9F5',
  folha: '#FFFFFF',
  sombra: '#2A1F66',

  // ── Nomes antigos ─────────────────────────────────────────────────────
  ink: '#15131F',
  charcoal: '#3E3A4E',
  slate: '#5E5A6E',
  mist: '#8E8A9E',
  cloud: 'rgba(110,100,150,0.10)',
  snow: '#F6F5FA',
  white: '#FFFFFF',
  border: '#E4E1EE',
  accent: '#15131F',
  accentLight: '#ECE9F5',
  highlight: 'rgba(91,67,200,0.14)',   // frase em leitura, na visão de Texto
  highlightSpoken: '#E4E1EE',
  playerBg: 'rgba(21,19,31,0.92)',
  playerBgFallback: '#15131FCC',
  hlSentence: 'rgba(140,119,240,0.35)', // destaque sobre a página do PDF
};

export type Paleta = typeof colors;

// ── PAPEL: editorial, cor de papel, serifa, terracota ──────────────────────
const paletaPapel: Paleta = {
  fundo: '#F7F3EC',
  fundoSimples: '#FBF8F2',
  celula: '#FFFFFF',
  celula2: '#F1EBE0',
  rotulo: '#1E1C19',
  rotulo2: '#5C564D',          // 6,6:1 sobre o papel
  rotulo3: '#8A8276',
  seta: '#C9C0B1',
  separador: '#E3DCCF',
  preench: 'rgba(120,100,70,0.10)',
  preench2: 'rgba(120,100,70,0.18)',
  realce: '#EDE6D9',
  folha: '#FBF8F2',
  sombra: '#3C2814',
  ink: '#1E1C19',
  charcoal: '#3B372F',
  slate: '#5C564D',
  mist: '#8A8276',
  cloud: 'rgba(120,100,70,0.10)',
  snow: '#F7F3EC',
  white: '#FFFFFF',
  border: '#E3DCCF',
  accent: '#1E1C19',
  accentLight: '#EDE6D9',
  highlight: '#F4DF95',                // marca-texto
  highlightSpoken: '#E3DCCF',
  playerBg: 'rgba(30,28,25,0.92)',
  playerBgFallback: '#1E1C19CC',
  hlSentence: 'rgba(244,215,110,0.55)',
};

// ── NOITE: escuro, âmbar, a cor da tela vem da capa ────────────────────────
const paletaNoite: Paleta = {
  fundo: '#0B0B0D',
  fundoSimples: '#0B0B0D',
  celula: '#1C1C1F',
  celula2: '#26262A',
  rotulo: '#F5F5F7',
  rotulo2: '#A1A1AA',          // 6,6:1 sobre #1C1C1F
  rotulo3: '#8E8E93',
  seta: '#4A4A50',
  separador: '#2E2E33',
  preench: 'rgba(118,118,128,0.24)',
  preench2: 'rgba(120,120,128,0.36)',
  realce: '#2C2C30',
  folha: '#1C1C1F',
  sombra: '#000000',
  ink: '#F5F5F7',
  charcoal: '#E4E4E7',
  slate: '#A1A1AA',
  mist: '#8E8E93',
  cloud: 'rgba(118,118,128,0.24)',
  snow: '#0B0B0D',
  white: '#1C1C1F',
  border: '#2E2E33',
  accent: '#F5F5F7',
  accentLight: '#26262A',
  highlight: 'rgba(255,159,10,0.28)',
  highlightSpoken: '#2C2C30',
  playerBg: 'rgba(28,28,31,0.94)',
  playerBgFallback: '#1C1C1FEE',
  hlSentence: 'rgba(255,159,10,0.35)',
};

/** Compatibilidade: quem pedia «a escura» recebe a Noite. */
export const paletaEscura = paletaNoite;

const PALETAS: Record<Tema, Paleta> = { vidro: colors, papel: paletaPapel, noite: paletaNoite };

export function useTema(): Paleta {
  return PALETAS[useTemaAtivo()];
}

// ── O que muda além da cor ─────────────────────────────────────────────────
// Fontes serifadas (Papel). 🚨 Fonte própria no iOS: NÃO somar `fontWeight`
// (o iOS procura a variante «bold» de um arquivo que não tem e cai no padrão).
export const FONTES = {
  serif: 'Newsreader_500Medium',
  serifItalico: 'Newsreader_500Medium_Italic',
  serifTexto: 'Newsreader_400Regular',
  serifTextoItalico: 'Newsreader_400Regular_Italic',
} as const;

export type Visual = {
  tema: Tema;
  escuro: boolean;
  acento: string;          // controle, link, aba ativa — contraste ≥ 4,5:1 no fundo
  acento2: string;         // o mesmo matiz, mais claro (enfeite, sobre cor escura)
  sobreAcento: string;     // texto/ícone em cima do acento
  frase: string;           // fundo da frase que está tocando (visão de Texto)
  palavra: string;         // fundo da palavra que está tocando
  sobrePalavra: string;
  /** Serifa nos títulos (Papel). undefined = SF Pro. */
  serifTitulo?: string;
  serifTituloItalico?: string;
  /** Serifa no texto corrido do leitor (Papel). */
  serifLeitura?: string;
  /** `grafica`: bloco de cor viva com o título em sans (Vidro).
   *  `livro`: capa de livro, título em serifa itálica e autor (Papel, Noite). */
  capa: 'grafica' | 'livro';
  raioCartao: number;
};

const VISUAIS: Record<Tema, Visual> = {
  vidro: {
    tema: 'vidro', escuro: false, acento: '#5B43C8', acento2: '#8C77F0', sobreAcento: '#FFFFFF',
    frase: 'rgba(91,67,200,0.12)', palavra: '#5B43C8', sobrePalavra: '#FFFFFF',
    capa: 'grafica', raioCartao: 30,
  },
  papel: {
    tema: 'papel', escuro: false, acento: '#B4472A', acento2: '#D9774F', sobreAcento: '#FFFFFF',
    frase: '#F4DF95', palavra: '#E9C75A', sobrePalavra: '#1E1C19',
    serifTitulo: FONTES.serif, serifTituloItalico: FONTES.serifItalico, serifLeitura: FONTES.serifTexto,
    capa: 'livro', raioCartao: 22,
  },
  noite: {
    tema: 'noite', escuro: true, acento: '#FF9F0A', acento2: '#FFB340', sobreAcento: '#000000',
    frase: 'rgba(255,159,10,0.26)', palavra: '#FF9F0A', sobrePalavra: '#000000',
    capa: 'livro', raioCartao: 26,
  },
};

export function useVisual(): Visual {
  return VISUAIS[useTemaAtivo()];
}

/** Paleta e visual de um tema qualquer — as miniaturas da Aparência. */
export const paletaDe = (t: Tema): Paleta => PALETAS[t];
export const visualDe = (t: Tema): Visual => VISUAIS[t];

/** Estilo de título: serifa no Papel (sem `fontWeight`), nada nos outros. */
export function estiloTitulo(v: Visual, italico = false): { fontFamily?: string; fontWeight?: '400' } {
  if (!v.serifTitulo) return {};
  return { fontFamily: italico ? v.serifTituloItalico : v.serifTitulo, fontWeight: '400' };
}

// ── Capas desenhadas ────────────────────────────────────────────────────────
// 🚨 A «capa» era a 1ª página do PDF: folha branca com letra miúda. A
//    biblioteca virava uma grade de papel em branco — foi o que mais pesou no
//    «está feio». Agora a capa é desenhada: a cor sai do título (sempre a
//    mesma para o mesmo livro) e o desenho segue o tema.
export type CorDeCapa = { fundo: string; texto: string; enfeite: string };

// Branco sobre cada fundo ≥ 4,9:1 (medido 21/12; a 1ª versão tinha 3,7:1).
const CAPAS_GRAFICAS: CorDeCapa[] = [
  { fundo: '#5B43C8', texto: '#FFFFFF', enfeite: '#8C77F0' },
  { fundo: '#C4452A', texto: '#FFFFFF', enfeite: '#FF9E85' },
  { fundo: '#0E7A5A', texto: '#FFFFFF', enfeite: '#4CC49A' },
  { fundo: '#1E66CC', texto: '#FFFFFF', enfeite: '#7DAEFF' },
  { fundo: '#94600A', texto: '#FFFFFF', enfeite: '#F2C063' },
  { fundo: '#B83A73', texto: '#FFFFFF', enfeite: '#F58DBE' },
  { fundo: '#0D7185', texto: '#FFFFFF', enfeite: '#5CC6D8' },
  { fundo: '#3B3F9E', texto: '#FFFFFF', enfeite: '#8A8FF0' },
];

const CAPAS_LIVRO: CorDeCapa[] = [
  { fundo: '#7A2E2A', texto: '#F3E6D3', enfeite: '#E8C9A8' },
  { fundo: '#1F3A5F', texto: '#F1E3B4', enfeite: '#E6C877' },
  { fundo: '#2F4A3A', texto: '#EFE6D2', enfeite: '#C9D8B6' },
  { fundo: '#9A5A22', texto: '#FFF4E6', enfeite: '#F2C89A' },
  { fundo: '#4B2E4F', texto: '#F0DDE8', enfeite: '#D4A9C8' },
  { fundo: '#3D4A55', texto: '#E9EEF2', enfeite: '#B8C6D1' },
  { fundo: '#55552A', texto: '#F1EBCF', enfeite: '#D8D29C' },
  { fundo: '#1E4D52', texto: '#D6EFEA', enfeite: '#9FD3CB' },
];

function hashTitulo(t: string): number {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function corDaCapa(titulo: string, estilo: Visual['capa']): CorDeCapa {
  const lista = estilo === 'grafica' ? CAPAS_GRAFICAS : CAPAS_LIVRO;
  return lista[hashTitulo(titulo || '?') % lista.length];
}

// ── Cores do sistema ──────────────────────────────────────────────────────
// Para os quadradinhos dos icones (o desenho dos Ajustes do iPhone) e para
// estados: cada uma tem o tom do claro e o do escuro, como no UIKit.
const SISTEMA_CLARO = {
  azul: '#007AFF', verde: '#34C759', indigo: '#5856D6', laranja: '#FF9500',
  rosa: '#FF2D55', roxo: '#AF52DE', vermelho: '#FF3B30', ciano: '#32ADE6',
  amarelo: '#FFCC00', cinza: '#8E8E93', marrom: '#A2845E', menta: '#00C7BE',
};
const SISTEMA_ESCURO: typeof SISTEMA_CLARO = {
  azul: '#0A84FF', verde: '#30D158', indigo: '#5E5CE6', laranja: '#FF9F0A',
  rosa: '#FF375F', roxo: '#BF5AF2', vermelho: '#FF453A', ciano: '#64D2FF',
  amarelo: '#FFD60A', cinza: '#8E8E93', marrom: '#AC8E68', menta: '#63E6E2',
};
export type CoresSistema = typeof SISTEMA_CLARO;
export function useSistema(): CoresSistema {
  return useVisual().escuro ? SISTEMA_ESCURO : SISTEMA_CLARO;
}

// Fontes — `System` e' o SF Pro no iOS.
export const fonts = {
  display: 'System',
  body: 'System',
  mono: 'Menlo',
};

// ── Escala tipografica do iOS (tamanho «Large», o padrao) ─────────────────
// 🚨 Toda regra de texto sai DAQUI, sempre com `lineHeight`: o padrao do React
//    Native cola as linhas em portugues, que tem mais acento e descendente.
//    O peso faz a hierarquia; o tamanho, nao.
export const tipo = {
  tituloGrande: { fontSize: 34, fontWeight: '700', lineHeight: 41, letterSpacing: 0.37 },
  titulo1:      { fontSize: 28, fontWeight: '700', lineHeight: 34, letterSpacing: 0.36 },
  titulo2:      { fontSize: 22, fontWeight: '700', lineHeight: 28, letterSpacing: 0.35 },
  titulo3:      { fontSize: 20, fontWeight: '600', lineHeight: 25, letterSpacing: 0.38 },
  destaque:     { fontSize: 17, fontWeight: '600', lineHeight: 22, letterSpacing: -0.41 },
  corpo:        { fontSize: 17, fontWeight: '400', lineHeight: 22, letterSpacing: -0.41 },
  chamada:      { fontSize: 16, fontWeight: '400', lineHeight: 21, letterSpacing: -0.32 },
  subtitulo:    { fontSize: 15, fontWeight: '400', lineHeight: 20, letterSpacing: -0.24 },
  nota:         { fontSize: 13, fontWeight: '400', lineHeight: 18, letterSpacing: -0.08 },
  legenda:      { fontSize: 12, fontWeight: '400', lineHeight: 16 },
  legenda2:     { fontSize: 11, fontWeight: '400', lineHeight: 13, letterSpacing: 0.06 },
} as const;

// ── Grade de 4/8 ──────────────────────────────────────────────────────────
export const espaco = {
  micro: 4,   // icone -> rotulo
  pequeno: 8, // dentro de um cartao
  medio: 12,  // item de lista
  padrao: 16, // 🚨 margem da tela: nao negocia
  ar: 24,     // entre blocos
  secao: 32,  // entre secoes
  heroi: 48,
} as const;

// Raios do iOS 26: listas e cartoes bem arredondados, botao em capsula, e a
// CAPA do livro quase reta — livro tem quina; capa de 24 lê como botao.
export const raio = {
  capa: 4, capaGrafica: 12, pequeno: 10, medio: 14, grande: 20, cartao: 26, folha: 34, pilula: 999,
} as const;

// 🚨 Alvo de toque minimo da Apple. E' requisito, nao sugestao.
export const TOQUE = 44;
export const FOLGA = { top: 10, bottom: 10, left: 10, right: 10 } as const;

// Vermelho de acao destrutiva — o systemRed. So' pinta o que apaga ou sai.
export const perigo = '#FF3B30';
// Verde de acerto (quiz da IA) — o systemGreen, so' para «certo».
export const sucesso = '#34C759';

// ── Acento ────────────────────────────────────────────────────────────────
/** O acento do tema em uso (contraste medido em cada fundo). */
export function useAcento(): string {
  return useVisual().acento;
}

/** O acento com transparencia — fundo do botao «tingido» do iOS. */
export function acentoSuave(ac: string, alfa = 0.15): string {
  const h = ac.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alfa})`;
}
