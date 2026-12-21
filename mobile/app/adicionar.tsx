// Colar texto ou mandar um link — /adicionar?modo=texto | ?modo=link
//
// O servidor responde NA HORA com o livro «preparando»; o trabalho (baixar a
// página, converter) roda lá em segundo plano. Então esta tela só envia e
// volta: o andamento aparece no cartão da biblioteca.
//
// 21/12/2026 — formulario agrupado do iOS: cada campo num bloco, a explicacao
// como rodape do bloco, e o botao preenchido no pe'.
//
// 21/12/2026 — o cursor e a selecao dos campos na cor do tema. O botao ja' vem
// do kit (`Botao`) na cor do tema.
// 🚨 Fica SEM titulo grande de proposito: os 41 pt a mais empurrariam o campo
//    de texto (220 pt de altura) para baixo do teclado num iPhone pequeno.
import { useMemo, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { enviarLink, enviarTexto, fraseDoErro } from '@/lib/api';
import { tipo, espaco, useTema, useVisual, type Paleta } from '@/lib/theme';
import { BarraTopo, Botao, BotaoVidro, Celula, Secao, ALTURA_BARRA } from '@/components/ios';

export default function Adicionar() {
  const c = useTema();
  const v = useVisual();
  const estilos = useMemo(() => criarEstilos(c), [c]);
  const ins = useSafeAreaInsets();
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
    <SafeAreaView style={estilos.tela} edges={['left', 'right', 'bottom']}>
      <KeyboardAvoidingView style={estilos.tela} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[estilos.conteudo, { paddingTop: ins.top + ALTURA_BARRA + espaco.pequeno }]}
          keyboardShouldPersistTaps="handled"
        >
          {ehLink ? (
            <Secao
              titulo="Endereço"
              rodape={'Página da web, ou arquivo no Google Drive, Google Docs, OneDrive ou Dropbox. O arquivo '
                + 'precisa estar compartilhado como «qualquer pessoa com o link». Pasta não serve: abra o '
                + 'arquivo e copie o link dele.'}
            >
              <Celula>
                <TextInput
                  value={corpo}
                  onChangeText={setCorpo}
                  placeholder="https://"
                  placeholderTextColor={c.rotulo3}
                  selectionColor={v.acento}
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
              </Celula>
            </Secao>
          ) : (
            <Secao titulo="Texto" rodape="Um artigo, um e-mail, qualquer texto copiado.">
              <Celula>
                <TextInput
                  value={corpo}
                  onChangeText={setCorpo}
                  placeholder="Cole o texto aqui"
                  placeholderTextColor={c.rotulo3}
                  selectionColor={v.acento}
                  multiline
                  textAlignVertical="top"
                  autoFocus
                  style={[estilos.campo, estilos.campoGrande]}
                  accessibilityLabel="Texto para ouvir"
                />
              </Celula>
            </Secao>
          )}

          <Secao titulo="Título">
            <Celula>
              <TextInput
                value={titulo}
                onChangeText={setTitulo}
                placeholder="Opcional"
                placeholderTextColor={c.rotulo3}
                selectionColor={v.acento}
                maxLength={200}
                style={estilos.campo}
                accessibilityLabel="Título, opcional"
              />
            </Celula>
          </Secao>
        </ScrollView>

        <View style={estilos.rodape}>
          {/* Sem texto pronto o botao fica apagado mas TOCAVEL: o toque explica o que falta. */}
          <Botao
            titulo="Adicionar"
            rotulo="Adicionar à biblioteca"
            icone="plus"
            onPress={enviar}
            carregando={enviando}
            cheio
            estilo={!pronto && estilos.apagado}
          />
        </View>
      </KeyboardAvoidingView>

      <BarraTopo
        titulo={ehLink ? 'Link' : 'Colar texto'}
        sempre
        esquerda={<BotaoVidro simbolo="chevron.left" rotulo="Voltar" onPress={() => router.back()} />}
      />
    </SafeAreaView>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  tela: { flex: 1, backgroundColor: c.fundo },
  conteudo: { paddingHorizontal: espaco.padrao },
  campo: { ...tipo.corpo, color: c.rotulo, paddingVertical: 0, minHeight: 30 },
  campoGrande: { minHeight: 220 },
  rodape: { paddingHorizontal: espaco.padrao, paddingVertical: espaco.pequeno },
  apagado: { opacity: 0.45 },
});
