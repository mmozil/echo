// Cliente API do Echo — fala com FastAPI em https://echo.hovio.com.br
import axios from 'axios';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';

export const API_BASE = 'https://echo.hovio.com.br';

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});

// Token em memoria: capa, pagina e audio sao carregados por componentes
// nativos (expo-image, track-player) que precisam do header na hora, sem
// poder esperar o SecureStore (que e assincrono).
let tokenEmMemoria: string | null = null;

export async function initAuthToken(): Promise<string | null> {
  tokenEmMemoria = await SecureStore.getItemAsync('echo_token').catch(() => null);
  return tokenEmMemoria;
}

/** Header de autenticacao para midia. Sem cookie no mobile — aqui e Bearer. */
export function authHeaders(): Record<string, string> | undefined {
  return tokenEmMemoria ? { Authorization: `Bearer ${tokenEmMemoria}` } : undefined;
}

// Inject Bearer token em toda request
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync('echo_token');
  if (token) {
    tokenEmMemoria = token;
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Um desvio só para o login por sessão vencida.
// 🚨 Com um livro aberto POR CIMA das abas e outro sendo preparado, a lista
//    (montada por baixo) consulta a cada 2 s: cada 401 mandava de novo para
//    /login, a tela remontava e o que se digitava sumia — medido: 15 respostas
//    401 em 7 s, e-mail apagado, ninguém conseguia entrar. Agora fecha o que
//    está por cima e TROCA as abas pelo login: nada da sessão vencida fica
//    montado consultando (e não sobra uma segunda cópia das abas na pilha).
let indoParaLogin = false;
/** Solta a trava: ao entrar, e quando o login sai de cena sem ninguém entrar. */
export function liberarDesvio() { indoParaLogin = false; }
export function irParaLogin() {
  if (indoParaLogin) return;
  indoParaLogin = true;
  try {
    if (router.canDismiss()) router.dismissAll();
    router.replace('/login');
  } catch {}
}

// 401 → limpar token e levar pra login
api.interceptors.response.use(
  (r) => r,
  async (err) => {
    // 🚨 Menos no próprio login e no cadastro: senha errada também volta 401, e
    //    mandar para /login quem já está nele remontava a tela — o e-mail e a
    //    senha digitados sumiam junto com o aviso de senha incorreta.
    const ehEntrada = /\/api\/auth\/(login|register)\b/.test(String(err.config?.url ?? ''));
    if (err.response?.status === 401 && !ehEntrada) {
      // 🚨 Um 401 ATRASADO — pedido que saiu com o token velho (ou sem token) e
      //    voltou depois que alguém entrou — não pode apagar o token NOVO.
      const atual = await SecureStore.getItemAsync('echo_token').catch(() => null);
      const enviado = String(err.config?.headers?.Authorization ?? '');
      if (atual && enviado !== `Bearer ${atual}`) return Promise.reject(err);
      // A sessão vence (30 dias, renovados pelo uso). Sem mandar para o login
      // aqui, o app ficaria numa tela de leitura que não carrega mais nada.
      tokenEmMemoria = null;
      await SecureStore.deleteItemAsync('echo_token').catch(() => {});
      irParaLogin();
    }
    return Promise.reject(err);
  }
);

// === Auth ===
export async function login(email: string, password: string) {
  const r = await api.post('/api/auth/login', { email, password });
  tokenEmMemoria = r.data.token;
  await SecureStore.setItemAsync('echo_token', r.data.token);
  liberarDesvio();
  return r.data;
}

export async function register(name: string, email: string, password: string) {
  const r = await api.post('/api/auth/register', { name, email, password });
  tokenEmMemoria = r.data.token;
  await SecureStore.setItemAsync('echo_token', r.data.token);
  return r.data;
}

export async function logout() {
  await api.post('/api/auth/logout').catch(() => {});
  tokenEmMemoria = null;
  await SecureStore.deleteItemAsync('echo_token');
}

export async function getMe() {
  const r = await api.get('/api/auth/me');
  return r.data;
}

// === Documents ===
export type DocSummary = {
  id: string;
  title: string;
  total_pages: number;
  total_chunks: number;
  has_cover?: boolean;
  current_chunk?: number;
  // 🚨 `list_documents` (src/database.py) ja' devolve os dois; o app
  //    ignorava e mostrava os livros todos iguais.
  last_read_at?: string;
  // Desde 21/12/2026 o livro nasce no servidor ANTES de estar pronto: o envio
  // responde na hora e o trabalho (OCR, conversão) roda em segundo plano.
  status?: EstadoDoc;
  status_detalhe?: string;
  progresso_atual?: number;
  progresso_total?: number;
  origem?: string;
  autor?: string;
};

// 🚨 O «autor» vem do METADADO do arquivo, e metadado mente: um .docx gerado
//    por script diz «python-docx»; PDF de escritório diz «Administrador» ou
//    «Microsoft Office User». Mostrar isso como autor do livro é pior que não
//    mostrar nada. Só passa nome de gente: duas palavras ou mais, sem número,
//    e nenhuma das assinaturas de programa conhecidas.
const NAO_E_AUTOR = /(python|docx|microsoft|office|word|adobe|acrobat|admin|user|usu[aá]rio|unknown|desconhecid|pdf|latex|tex\b|calibre|writer|libre|google|scanner|hp |canon|epson|ilovepdf|smallpdf)/i;
export function autorDe(d: Pick<DocSummary, 'autor'>): string | undefined {
  const a = (d.autor || '').trim();
  if (!a || a.length > 60 || /\d/.test(a) || NAO_E_AUTOR.test(a)) return undefined;
  if (a.split(/\s+/).length < 2) return undefined;
  return a;
}

// A capa de verdade so' vai quando a 1ª pagina provavelmente E' uma capa:
// livro digital, ou PDF comprido (livro). PDF curto e' documento — a 1ª
// pagina e' texto miudo em folha branca. Foto de pagina, texto e link nunca
// tem capa. O resto ganha a capa desenhada no estilo do tema.
export function temCapaDeLivro(d: Pick<DocSummary, 'origem' | 'total_pages' | 'has_cover' | 'status'>): boolean {
  if (d.has_cover === false || d.status === 'processando' || d.status === 'erro') return false;
  if (d.origem === 'epub') return true;
  if (!d.origem || d.origem === 'pdf' || d.origem === 'pdf_escaneado') return (d.total_pages ?? 0) >= 30;
  return false;
}

export type EstadoDoc = 'processando' | 'acrescentando' | 'pronto' | 'erro';

export type Chunk = {
  index: number;
  page: number;
  text: string;
  has_audio: boolean;
  duration_ms?: number;
};

export type DocDetail = {
  document: DocSummary;
  chunks: Chunk[];
  progress?: { current_chunk: number; position_ms: number };
  audio_ready: number;
  audio_total: number;
};

// 🚨 Sem `estado=todos` o servidor esconde o que não está pronto — de
//    propósito, para o app ANTIGO não abrir um livro sem trechos. Este app
//    mostra o andamento, então pede tudo.
export async function listDocuments(): Promise<DocSummary[]> {
  const r = await api.get('/api/documents', { params: { estado: 'todos' } });
  return r.data.documents || [];
}

export const estaPronto = (d?: Pick<DocSummary, 'status'>) => !d?.status || d.status === 'pronto';
/** Abre para leitura: pronto OU recebendo páginas no fim (o servidor mantém o
 *  livro legível durante o OCR das páginas novas — `add_pages` em main.py). */
export const estaLegivel = (d?: Pick<DocSummary, 'status'>) => estaPronto(d) || d?.status === 'acrescentando';

// === Entrada de documentos ===
// Arquivo vindo do seletor do iPhone (Arquivos, Drive, OneDrive, Dropbox) ou
// da câmera/galeria. O React Native monta o multipart a partir do `uri`.
export type ArquivoLocal = { uri: string; name: string; mimeType?: string | null };

const ENVIO = { timeout: 180_000 };   // fotos de um livro inteiro sobem devagar no 4G

async function formulario(campo: 'file' | 'files', arquivos: ArquivoLocal[], titulo?: string) {
  const fd = new FormData();
  for (const a of arquivos) {
    const tipoArq = a.mimeType || 'application/octet-stream';
    if (Platform.OS === 'web') {
      // 🚨 No navegador o FormData só aceita Blob: o objeto {uri, name, type}
      //    é do React Native e viraria o texto «[object Object]» (422 no servidor).
      const blob = await (await fetch(a.uri)).blob();
      fd.append(campo, new File([blob], a.name, { type: a.mimeType || blob.type || tipoArq }));
    } else {
      fd.append(campo, { uri: a.uri, name: a.name, type: tipoArq } as any);
    }
  }
  if (titulo?.trim()) fd.append('titulo', titulo.trim());
  return fd;
}

// No iPhone o React Native põe a fronteira (boundary) do multipart sozinho;
// no navegador quem põe é o próprio navegador — e só se o cabeçalho vier vazio.
const CABECALHO_ENVIO = Platform.OS === 'web' ? undefined : { 'Content-Type': 'multipart/form-data' };

/** Um arquivo = um livro. Várias FOTOS = um livro só, na ordem dada. */
export async function enviarArquivo(arquivo: ArquivoLocal, titulo?: string) {
  const r = await api.post('/api/documents', await formulario('file', [arquivo], titulo), {
    ...ENVIO, headers: CABECALHO_ENVIO,
  });
  return r.data as { id: string; status: EstadoDoc };
}

export async function enviarFotos(fotos: ArquivoLocal[], titulo?: string) {
  const r = await api.post('/api/documents', await formulario('files', fotos, titulo), {
    ...ENVIO, headers: CABECALHO_ENVIO,
  });
  return r.data as { id: string; status: EstadoDoc };
}

/** Fotos novas entram no FIM de um livro que já existe. */
export async function acrescentarFotos(docId: string, fotos: ArquivoLocal[]) {
  const r = await api.post(`/api/documents/${docId}/paginas`, await formulario('files', fotos), {
    ...ENVIO, headers: CABECALHO_ENVIO,
  });
  return r.data as { id: string; status: EstadoDoc };
}

export async function enviarLink(url: string, titulo?: string) {
  const r = await api.post('/api/documents/link', { url: url.trim(), titulo: titulo?.trim() || '' });
  return r.data as { id: string; status: EstadoDoc };
}

export async function enviarTexto(texto: string, titulo?: string) {
  const r = await api.post('/api/documents/texto', { texto, titulo: titulo?.trim() || '' });
  return r.data as { id: string; status: EstadoDoc };
}

export async function tentarDeNovo(docId: string) {
  return (await api.post(`/api/documents/${docId}/tentar-de-novo`)).data;
}

export async function renomearDocumento(docId: string, titulo: string) {
  return (await api.put(`/api/documents/${docId}`, { title: titulo })).data;
}

export async function apagarDocumento(docId: string) {
  return (await api.delete(`/api/documents/${docId}`)).data;
}

/** A frase que o servidor escreveu para o erro — nunca o código cru. */
export function fraseDoErro(e: any, padrao = 'Não deu certo. Tente de novo.'): string {
  const d = e?.response?.data?.detail;
  if (typeof d === 'string' && d.trim()) return d;
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg);
  if (!e?.response) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
  return padrao;
}

export async function getDocument(id: string): Promise<DocDetail> {
  const r = await api.get(`/api/documents/${id}`);
  return r.data;
}

export type TocItem = { level: number; title: string; page: number };

export async function getToc(docId: string): Promise<TocItem[]> {
  const r = await api.get(`/api/documents/${docId}/toc`);
  return r.data.toc || [];
}

// === Vozes ===
// Português e mais cinco idiomas. A escolhida fica na CONTA (users.voice),
// então o app e a web mostram a mesma voz — localStorage não atravessaria
// aparelho. `idioma` é o nome legível do grupo («Inglês (EUA)»).
export type Voz = { name: string; label: string; gender: string; locale: string; idioma?: string; aviso?: string };

export async function getVoices(): Promise<{ voices: Voz[]; selected: string }> {
  const r = await api.get('/api/voices', { params: { language: 'todas' } });
  return { voices: r.data.voices || [], selected: r.data.selected };
}

/** Vozes em grupos por idioma, português primeiro (a ordem do servidor). */
export function vozesPorIdioma(vozes: Voz[]): Array<{ idioma: string; vozes: Voz[] }> {
  const grupos: Array<{ idioma: string; vozes: Voz[] }> = [];
  for (const v of vozes) {
    const nome = v.idioma || v.locale || 'Outras';
    let g = grupos.find(x => x.idioma === nome);
    if (!g) { g = { idioma: nome, vozes: [] }; grupos.push(g); }
    g.vozes.push(v);
  }
  return grupos;
}

export async function saveVoice(voice: string) {
  const r = await api.put('/api/voices/selected', { voice });
  return r.data;
}

export async function getChunkAudio(docId: string, chunkIndex: number, voice = '', timeout?: number) {
  const r = await api.post(`/api/documents/${docId}/chunks/${chunkIndex}/audio`, null, {
    params: { rate: '+0%', pitch: '+0Hz', voice },
    ...(timeout ? { timeout } : {}),
  });
  return r.data as {
    audio_url: string;
    boundaries: Array<{ offset_ms: number; duration_ms: number; text: string }>;
    text: string;
    cached: boolean;
    chunk_index: number;
    page: number;
  };
}

export async function getPageWords(docId: string, page: number) {
  const r = await api.get(`/api/documents/${docId}/pages/${page}/words`);
  return r.data.words as Array<{
    word: string;
    x0: number; y0: number; x1: number; y1: number;
  }>;
}

export async function saveProgress(docId: string, chunkIndex: number, positionMs = 0) {
  // 🚨 O servidor quer INTEIRO: a posição do player vem fracionada (1219.311)
  //    e o 422 resultante era engolido pelo `.catch` — o progresso não salvava.
  return api.put(`/api/documents/${docId}/progress`, null, {
    params: { current_chunk: chunkIndex, position_ms: Math.max(0, Math.round(positionMs)) },
  });
}

// A midia agora exige sessao no servidor. Na web quem autentica e o cookie
// httponly (img/audio nao mandam header); aqui nao ha cookie, entao vai o
// mesmo Bearer por header — expo-image aceita headers no source e o
// track-player aceita headers na track.
export function audioUrl(filename: string) {
  return `${API_BASE}${filename}`;
}

export function pageImageUrl(docId: string, page: number) {
  return { uri: `${API_BASE}/api/documents/${docId}/pages/${page}.png`, headers: authHeaders() };
}

export function coverUrl(docId: string) {
  return { uri: `${API_BASE}/api/covers/${docId}.png`, headers: authHeaders() };
}

// === Busca dentro dos livros ===
// 🚨 `GET /api/documents/{id}/search` existe no servidor desde sempre e o app
//    NUNCA o usou — foi um dos buracos medidos ao comparar o que a API oferece
//    com o que o app consome. Devolve o trecho com contexto dos dois lados.
export type Achado = {
  chunk_index: number;
  page: number;
  snippet: string;
  position: number;
};

export async function buscarNoLivro(docId: string, q: string): Promise<Achado[]> {
  const r = await api.get(`/api/documents/${docId}/search`, { params: { q } });
  return (r.data?.results || []) as Achado[];
}


// === Marcadores ===
// Formato lido em src/database.py (tabela `marcadores`): a página é `pagina`.
export type Marcador = {
  id: string;
  document_id: string;
  chunk_index: number;
  pagina: number;
  trecho: string;
  nota: string;
  created_at?: string;
  documento?: string;   // só na lista geral (/api/marcadores)
};

export async function listarMarcadores(docId: string): Promise<Marcador[]> {
  return (await api.get(`/api/documents/${docId}/marcadores`)).data.marcadores || [];
}

export async function criarMarcador(docId: string, chunkIndex: number, nota = ''): Promise<Marcador> {
  return (await api.post(`/api/documents/${docId}/marcadores`, { chunk_index: chunkIndex, nota })).data;
}

export async function editarMarcador(id: string, nota: string) {
  return (await api.put(`/api/marcadores/${id}`, { nota })).data;
}

export async function apagarMarcador(id: string) {
  return (await api.delete(`/api/marcadores/${id}`)).data;
}

// === IA ===
// Desligada no servidor até haver chave: aí as rotas dão 503 com frase, e a
// tela mostra a frase. `escopo` = 'livro' ou 'paginas:A-B'.
export type TipoIa = 'resumo' | 'quiz' | 'podcast';
// Formato lido em main.py (`_ia_gerar`): o resultado vem ACHATADO junto do
// status — resumo traz `texto`, quiz traz `perguntas`, podcast traz `falas`.
export type PerguntaQuiz = { pergunta: string; opcoes: string[]; correta: number; explicacao: string; pagina: number };
export type ResultadoIa = {
  status: 'vazio' | 'gerando' | 'pronto' | 'erro';
  erro?: string;
  texto?: string;
  perguntas?: PerguntaQuiz[];
  titulo?: string;
  falas?: Array<{ quem: string; texto: string }>;
  duracao_ms?: number;
};

export async function iaStatus(): Promise<{ ligada: boolean; modelo: string }> {
  return (await api.get('/api/ia/status')).data;
}

export async function iaLer(docId: string, tipoIa: TipoIa, escopo: string): Promise<ResultadoIa> {
  return (await api.get(`/api/documents/${docId}/ia/${tipoIa}`, { params: { escopo } })).data;
}

export async function iaGerar(docId: string, tipoIa: TipoIa, escopo: string, refazer = false): Promise<ResultadoIa> {
  return (await api.post(`/api/documents/${docId}/ia/${tipoIa}`, { escopo, refazer })).data;
}

export type RespostaIa = { resposta: string; paginas: number[]; no_livro: boolean };

export async function iaPerguntar(
  docId: string, pergunta: string, escopo: string,
  historico: Array<{ pergunta: string; resposta: string }> = [],
): Promise<RespostaIa> {
  const r = await api.post(`/api/documents/${docId}/ia/perguntar`, { pergunta, escopo, historico }, { timeout: 180_000 });
  return r.data;
}

export function podcastUrl(docId: string, escopo: string) {
  return `${API_BASE}/api/documents/${docId}/ia/podcast.mp3?escopo=${encodeURIComponent(escopo)}`;
}
