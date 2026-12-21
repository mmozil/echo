// Colar texto ou mandar um link — /adicionar?modo=texto | ?modo=link
//
// O servidor responde NA HORA com o livro «preparando»; o trabalho (baixar a
// página, converter) roda lá em segundo plano. Então esta tela só envia e
// volta: o andamento aparece no cartão da biblioteca.
import { useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import Svg, { Path } from 'react-native-svg';
import { enviarLink, enviarTexto, fraseDoErro } from '@/lib/api';
import { tipo, espaco, raio, useTema, useAcento, type Paleta } from '@/lib/theme';
import { Toque } from '@/components/Toque';

export default function Adicionar() {
  const c = useTema();
  const ac = useAcento();
  const estilos = useMemo(() => criarEstilos(c, ac), [c, ac]);
  const qc = useQueryClient();
  const { modo } = useLocalSearchParams<{ modo?: string }>();
  const ehLink = modo === 'link';

  const [corpo, setCorpo] = useState('');
  const [titulo, setTitulo] = useState('');
  const [enviando, setEnviando] = useState(false);

  const pronto = ehLink ? /^https?:\/\/\S+\.\S+/i.test(corpo.trim()) : corpo.trim().length > 0;

  async function enviar() {
    if (!pronto || enviando) {
      if (!pronto) {
        Alert.alert(ehLink ? 'Link incompleto' : 'Falta o texto',
          ehLink ? 'Cole o endereço inteiro, começando por https://' : 'Cole o texto que você quer ouvir.');
      }
      return;
    }
    setEnviando(true);
    try {
      if (ehLink) await enviarLink(corpo, titulo);
      else await enviarTexto(corpo, titulo);
      await qc.invalidateQueries({ queryKey: ['documents'] });
      router.back();
    } catch (e: any) {
      Alert.alert('Não enviei', fraseDoErro(e));
    } finally {
      setEnviando(false);
    }
  }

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
          <Text style={estilos.titulo}>{ehLink ? 'Link' : 'Colar texto'}</Text>
          <View style={estilos.voltar} />
        </View>

        <ScrollView contentContainerStyle={estilos.conteudo} keyboardShouldPersistTaps="handled">
          {ehLink ? (
            <>
              <TextInput
                value={corpo}
                onChangeText={setCorpo}
                placeholder="https://"
                placeholderTextColor={c.mist}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                textContentType="URL"
                returnKeyType="send"
                onSubmitEditing={enviar}
                autoFocus
                style={estilos.campo}
                accessibilityLabel="Endereço do link"
              />
              <Text style={estilos.dica}>
                Página da web, ou arquivo no Google Drive, Google Docs, OneDrive ou Dropbox. O arquivo
                precisa estar compartilhado como «qualquer pessoa com o link». Pasta não serve: abra o
                arquivo e copie o link dele.
              </Text>
            </>
          ) : (
            <>
              <TextInput
                value={corpo}
                onChangeText={setCorpo}
                placeholder="Cole o texto aqui"
                placeholderTextColor={c.mist}
                multiline
                textAlignVertical="top"
                autoFocus
                style={[estilos.campo, estilos.campoGrande]}
                accessibilityLabel="Texto para ouvir"
              />
              <Text style={estilos.dica}>Um artigo, um e-mail, qualquer texto copiado.</Text>
            </>
          )}

          <TextInput
            value={titulo}
            onChangeText={setTitulo}
            placeholder="Título (opcional)"
            placeholderTextColor={c.mist}
            maxLength={200}
            style={estilos.campo}
            accessibilityLabel="Título, opcional"
          />
        </ScrollView>

        <View style={estilos.rodape}>
          <Toque rotulo="Adicionar à biblioteca" onPress={enviar} disabled={enviando}
            style={[estilos.enviar, (!pronto || enviando) && estilos.enviarDesligado]}>
            {enviando ? <ActivityIndicator color="white" /> : <Text style={estilos.enviarTexto}>Adicionar</Text>}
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
  titulo: { ...tipo.destaque, color: c.ink },
  conteudo: { padding: espaco.padrao, gap: espaco.medio },
  campo: {
    ...tipo.corpo, color: c.ink, backgroundColor: c.white,
    borderWidth: 1, borderColor: c.border, borderRadius: raio.medio,
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.medio,
  },
  campoGrande: { minHeight: 220 },
  dica: { ...tipo.nota, color: c.slate },
  rodape: { paddingHorizontal: espaco.padrao, paddingVertical: espaco.pequeno },
  enviar: {
    minHeight: 52, borderRadius: raio.medio, backgroundColor: ac,
    alignItems: 'center', justifyContent: 'center',
  },
  enviarDesligado: { opacity: 0.45 },
  enviarTexto: { ...tipo.destaque, color: 'white' },
});
