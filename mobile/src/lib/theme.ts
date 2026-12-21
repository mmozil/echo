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
import { useColorScheme } from 'react-native';

export const colors = {
  // ── Nomes da Apple ───────────────────────────────────────────────────
  fundo: '#F2F2F7',            // systemGroupedBackground — o chao das telas
  fundoSimples: '#FFFFFF',     // systemBackground — leitura, folhas simples
  celula: '#FFFFFF',           // secondarySystemGroupedBackground — cartoes e listas
  celula2: '#F2F2F7',          // tertiarySystemGroupedBackground — dentro do cartao
  rotulo: '#000000',           // label
  rotulo2: '#6C6C70',          // secondaryLabel (contraste aumentado, 5,0:1)
  rotulo3: '#8E8E93',          // systemGray — SO' glifo, placeholder e legenda pequena
  seta: '#C4C4C7',             // tertiaryLabel — o «>» das linhas
  separador: '#C6C6C8',        // opaqueSeparator
  preench: 'rgba(118,118,128,0.12)',  // tertiarySystemFill — campo, trilho, osso
  preench2: 'rgba(120,120,128,0.20)', // systemFill — botao cinza
  realce: '#D1D1D6',           // systemGray4 — linha tocada
  folha: '#FFFFFF',            // fundo das folhas que sobem
  sombra: '#000000',

  // ── Nomes antigos (mesmos valores) ────────────────────────────────────
  ink: '#000000',
  charcoal: '#3A3A3C',
  slate: '#6C6C70',
  mist: '#8E8E93',
  cloud: 'rgba(118,118,128,0.12)',
  snow: '#F2F2F7',
  white: '#FFFFFF',
  border: '#C6C6C8',
  accent: '#000000',
  accentLight: '#E5E5EA',
  highlight: '#BFDBFE',         // frase em leitura, na visao de Texto
  highlightSpoken: '#D4D4D8',
  playerBg: 'rgba(20, 20, 22, 0.96)',
  playerBgFallback: '#14141680',
  hlSentence: 'rgba(165, 175, 250, 0.42)', // destaque sobre a pagina do PDF
};

export type Paleta = typeof colors;

// Escada de elevacao do iOS no escuro: #000 -> #1C1C1E -> #2C2C2E.
export const paletaEscura: Paleta = {
  ...colors,
  fundo: '#000000',
  fundoSimples: '#000000',
  celula: '#1C1C1E',
  celula2: '#2C2C2E',
  rotulo: '#FFFFFF',
  rotulo2: '#98989F',          // secondaryLabel do escuro: 6,6:1 sobre #1C1C1E
  rotulo3: '#8E8E93',
  seta: '#5A5A5E',
  separador: '#38383A',
  preench: 'rgba(118,118,128,0.24)',
  preench2: 'rgba(120,120,128,0.36)',
  realce: '#3A3A3C',
  folha: '#1C1C1E',
  ink: '#FFFFFF',
  charcoal: '#E5E5EA',
  slate: '#98989F',
  mist: '#8E8E93',
  cloud: 'rgba(118,118,128,0.24)',
  snow: '#000000',
  white: '#1C1C1E',
  border: '#38383A',
  accent: '#FFFFFF',
  accentLight: '#2C2C2E',
  highlight: '#39406F',
  highlightSpoken: '#3A3A3C',
};

export function useTema(): Paleta {
  return useColorScheme() === 'dark' ? paletaEscura : colors;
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
  return useColorScheme() === 'dark' ? SISTEMA_ESCURO : SISTEMA_CLARO;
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
  capa: 4, pequeno: 10, medio: 14, grande: 20, cartao: 26, folha: 34, pilula: 999,
} as const;

// 🚨 Alvo de toque minimo da Apple. E' requisito, nao sugestao.
export const TOQUE = 44;
export const FOLGA = { top: 10, bottom: 10, left: 10, right: 10 } as const;

// Vermelho de acao destrutiva — o systemRed. So' pinta o que apaga ou sai.
export const perigo = '#FF3B30';
// Verde de acerto (quiz da IA) — o systemGreen, so' para «certo».
export const sucesso = '#34C759';

// ── Acento em dois tons, por CONTRASTE medido ─────────────────────────────
// 🚨 O `#8C9CFF` da' 2,44:1 sobre o fundo claro — reprova como texto. O tom
//    claro mantem o matiz (231,7 graus) e sobe para 4,68:1; sobre o escuro o
//    original da' 7,28:1 e fica.
export const acento = {
  sobreClaro: '#455FFF',
  sobreEscuro: '#8C9CFF',
} as const;

/** O acento certo para o esquema em uso. */
export function useAcento(): string {
  return useColorScheme() === 'dark' ? acento.sobreEscuro : acento.sobreClaro;
}

/** O acento com transparencia — fundo do botao «tingido» do iOS. */
export function acentoSuave(ac: string, alfa = 0.15): string {
  const h = ac.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alfa})`;
}
