// Fotografar páginas de um livro físico — elas viram um livro só, com o texto
// lido da imagem pelo servidor (OCR).
//
// Duas entradas:
//   · /fotos                → livro novo (pede um título opcional)
//   · /fotos?docId=<id>     → páginas novas no FIM de um livro que já existe
//
// 🚨 A foto do iPhone tem 4032 px e 3–4 MB. O servidor reduz para 2.600 px no
//    lado maior antes do OCR (`_LADO_MAXIMO_FOTO` em src/importar.py): mandar
//    maior que isso é gastar 4G à toa. O app reduz para o MESMO tamanho, então
//    o OCR recebe exatamente o que receberia.
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Linking, Platform,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import Svg, { Path } from 'react-native-svg';
import { acrescentarFotos, enviarFotos, fraseDoErro, type ArquivoLocal } from '@/lib/api';
import { tipo, espaco, raio, useTema, useAcento, type Paleta } from '@/lib/theme';
import { Toque } from '@/components/Toque';

const LADO_MAXIMO = 2600;          // o mesmo do servidor
const POR_ENVIO = 60;              // ~60 MB: cabe com folga no limite de 300 MB do servidor

type Foto = { uri: string; largura: number; altura: number };

async function reduzir(f: Foto): Promise<Foto> {
  const maior = Math.max(f.largura, f.altura);
  if (!maior || maior <= LADO_MAXIMO) return f;
  const ctx = ImageManipulator.manipulate(f.uri);
  try {
    if (f.largura >= f.altura) ctx.resize({ width: LADO_MAXIMO });
    else ctx.resize({ height: LADO_MAXIMO });
    const img = await ctx.renderAsync();
    try {
      const r = await img.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
      return { uri: r.uri, largura: r.width, altura: r.height };
    } finally {
      img.release();   // a imagem decodificada vive no nativo: 60 fotos sem soltar pesam
    }
  } finally {
    ctx.release();
  }
}

export default function Fotos() {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const qc = useQueryClient();
  const { docId, origem, livro } = useLocalSearchParams<{ docId?: string; origem?: string; livro?: string }>();
  const acrescentar = !!docId;

  const [fotos, setFotos] = useState<Foto[]>([]);
  const [titulo, setTitulo] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);

  // Só a CÂMERA pede permissão. A galeria do iOS 14+ (PHPicker) entrega apenas
  // as fotos que a pessoa escolhe, sem acesso ao rolo inteiro: pedir permissão
  // ali assustaria à toa — e quem negasse ficaria bloqueado sem motivo.
  async function permissaoDaCamera() {
    const r = await ImagePicker.requestCameraPermissionsAsync();
    if (r.granted) return true;
    // 🚨 Recusa explica e LEVA: sem o botão, quem negou uma vez não acha o caminho.
    Alert.alert(
      'Sem acesso à câmera',
      'O Discoo precisa da câmera para fotografar as páginas. Ligue nos Ajustes do iPhone.',
      [{ text: 'Agora não', style: 'cancel' }, { text: 'Abrir Ajustes', onPress: () => Linking.openSettings() }],
    );
    return false;
  }

  async function fotografar() {
    if (!(await permissaoDaCamera())) return;
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85, exif: false });
    if (r.canceled || !r.assets?.length) return;
    const a = r.assets[0];
    setFotos(prev => [...prev, { uri: a.uri, largura: a.width, altura: a.height }]);
  }

  async function daGaleria() {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      // 🚨 A ordem do toque é a ordem das páginas: sem isto o iOS devolve na
      //    ordem da galeria, e a página 3 podia virar a 1.
      orderedSelection: true,
      selectionLimit: 0,
      quality: 0.85,
      exif: false,
    });
    if (r.canceled || !r.assets?.length) return;
    setFotos(prev => [...prev, ...r.assets.map(a => ({ uri: a.uri, largura: a.width, altura: a.height }))]);
  }

  // Entrar pela «galeria» abre a galeria de cara — é o que a pessoa escolheu.
  // 🚨 Espera a tela terminar de entrar: o iOS recusa abrir a câmera ou a
  //    galeria no meio da transição, e a chamada some sem erro.
  useEffect(() => {
    const t = setTimeout(() => {
      if (origem === 'galeria') daGaleria().catch(() => {});
      else if (origem === 'camera') fotografar().catch(() => {});
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function tirar(i: number) {
    Alert.alert(`Tirar a página ${i + 1}?`, 'A foto sai só desta lista, não da galeria.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Tirar', style: 'destructive', onPress: () => setFotos(prev => prev.filter((_, j) => j !== i)) },
    ]);
  }

  async function enviar() {
    if (!fotos.length || ocupado) return;
    if (fotos.length > POR_ENVIO) {
      Alert.alert('Muitas páginas de uma vez',
        `Envie até ${POR_ENVIO} por vez. Depois, abra o livro e use «Acrescentar páginas» para o resto.`);
      return;
    }
    try {
      const prontas: ArquivoLocal[] = [];
      for (let i = 0; i < fotos.length; i++) {
        setOcupado(`Preparando a página ${i + 1} de ${fotos.length}`);
        const f = await reduzir(fotos[i]);
        prontas.push({ uri: f.uri, name: `pagina-${String(i + 1).padStart(3, '0')}.jpg`, mimeType: 'image/jpeg' });
      }
      setOcupado(fotos.length > 1 ? `Enviando ${fotos.length} páginas` : 'Enviando a página');
      if (acrescentar) await acrescentarFotos(String(docId), prontas);
      else await enviarFotos(prontas, titulo);
      await qc.invalidateQueries({ queryKey: ['documents'] });
      if (acrescentar) await qc.invalidateQueries({ queryKey: ['document', String(docId)] });
      router.back();
    } catch (e: any) {
      Alert.alert('Não enviei', fraseDoErro(e));
    } finally {
      setOcupado(null);
    }
  }

  const n = fotos.length;
  const rotuloEnviar = acrescentar
    ? `Acrescentar ${n} ${n === 1 ? 'página' : 'páginas'}`
    : `Enviar ${n} ${n === 1 ? 'página' : 'páginas'}`;

  return (
    <SafeAreaView style={estilos.tela} edges={['top', 'left', 'right', 'bottom']}>
      <KeyboardAvoidingView style={estilos.tela} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={estilos.topo}>
          <Toque rotulo="Voltar" onPress={() => router.back()} style={estilos.voltar}>
            <Svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke={c.ink}
              strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M15 5l-7 7 7 7" />
            </Svg>
          </Toque>
          <Text style={estilos.titulo} numberOfLines={1}>
            {acrescentar ? 'Acrescentar páginas' : 'Fotografar páginas'}
          </Text>
          <View style={estilos.voltar} />
        </View>

        <FlatList
          data={fotos}
          keyExtractor={(f, i) => `${f.uri}-${i}`}
          numColumns={3}
          columnWrapperStyle={{ gap: espaco.pequeno }}
          contentContainerStyle={estilos.lista}
          ListHeaderComponent={
            <View style={{ gap: espaco.medio, marginBottom: espaco.medio }}>
              <Text style={estilos.explica}>
                {acrescentar
                  ? `As páginas entram no fim de «${livro || 'este livro'}», na ordem abaixo.`
                  : 'Fotografe uma página por foto, na ordem do livro. Luz boa, página inteira no quadro e sem dedo sobre o texto.'}
              </Text>
              {!acrescentar ? (
                <TextInput
                  value={titulo}
                  onChangeText={setTitulo}
                  placeholder="Título (opcional)"
                  placeholderTextColor={c.mist}
                  maxLength={200}
                  style={estilos.campo}
                  accessibilityLabel="Título do livro, opcional"
                />
              ) : null}
              <View style={estilos.botoes}>
                <Toque rotulo="Fotografar uma página" onPress={fotografar} style={[estilos.botao, estilos.botaoForte]}>
                  <Text style={[estilos.botaoTexto, estilos.botaoTextoForte]}>Fotografar página</Text>
                </Toque>
                <Toque rotulo="Escolher fotos da galeria" onPress={daGaleria} style={estilos.botao}>
                  <Text style={estilos.botaoTexto}>Da galeria</Text>
                </Toque>
              </View>
              {n ? <Text style={estilos.contagem}>{n} {n === 1 ? 'página' : 'páginas'} · toque numa para tirar</Text> : null}
            </View>
          }
          ListEmptyComponent={
            <Text style={estilos.vazio}>Nenhuma página ainda.</Text>
          }
          renderItem={({ item, index }) => (
            <Toque rotulo={`Página ${index + 1}. Toque para tirar.`} onPress={() => tirar(index)}
              alvoMinimo={false} escala={0.97} style={estilos.miniatura}>
              <Image source={{ uri: item.uri }} style={estilos.miniaturaImagem} contentFit="cover" />
              <View style={estilos.numero}><Text style={estilos.numeroTexto}>{index + 1}</Text></View>
            </Toque>
          )}
        />

        <View style={estilos.rodape}>
          <Toque
            rotulo={rotuloEnviar}
            onPress={enviar}
            disabled={!n || !!ocupado}
            style={[estilos.enviar, (!n || !!ocupado) && estilos.enviarDesligado]}
          >
            {ocupado ? (
              <View style={estilos.enviarLinha}>
                <ActivityIndicator color="white" />
                <Text style={estilos.enviarTexto}>{ocupado}</Text>
              </View>
            ) : (
              <Text style={estilos.enviarTexto}>{n ? rotuloEnviar : 'Fotografe a primeira página'}</Text>
            )}
          </Toque>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const criarEstilos = (c: Paleta, ac: string) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.snow },
  topo: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: espaco.pequeno, paddingVertical: espaco.micro,
  },
  voltar: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  titulo: { ...tipo.destaque, color: c.ink, flex: 1, textAlign: 'center' },
  lista: { paddingHorizontal: espaco.padrao, paddingBottom: espaco.heroi, gap: espaco.pequeno },
  explica: { ...tipo.subtitulo, color: c.slate },
  campo: {
    ...tipo.corpo, color: c.ink, backgroundColor: c.white,
    borderWidth: 1, borderColor: c.border, borderRadius: raio.medio,
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.medio,
  },
  botoes: { flexDirection: 'row', gap: espaco.pequeno },
  botao: {
    flex: 1, minHeight: 48, borderRadius: raio.medio, borderWidth: 1, borderColor: c.border,
    backgroundColor: c.white, alignItems: 'center', justifyContent: 'center',
  },
  botaoForte: { backgroundColor: c.ink, borderColor: c.ink },
  botaoTexto: { ...tipo.destaque, color: c.ink },
  botaoTextoForte: { color: c.snow },
  contagem: { ...tipo.nota, color: c.slate },
  vazio: { ...tipo.chamada, color: c.mist, textAlign: 'center', paddingVertical: espaco.heroi },
  miniatura: { flex: 1 / 3, aspectRatio: 0.75, borderRadius: raio.pequeno, overflow: 'hidden', backgroundColor: c.cloud },
  miniaturaImagem: { width: '100%', height: '100%' },
  numero: {
    position: 'absolute', left: espaco.micro, bottom: espaco.micro,
    minWidth: 24, paddingHorizontal: 6, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)',
  },
  numeroTexto: { ...tipo.legenda, fontWeight: '700', color: 'white', textAlign: 'center' },
  rodape: { paddingHorizontal: espaco.padrao, paddingTop: espaco.pequeno, paddingBottom: espaco.pequeno },
  enviar: {
    minHeight: 52, borderRadius: raio.medio, backgroundColor: ac,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: espaco.padrao,
  },
  enviarDesligado: { opacity: 0.45 },
  enviarLinha: { flexDirection: 'row', alignItems: 'center', gap: espaco.pequeno },
  enviarTexto: { ...tipo.destaque, color: 'white' },
});
