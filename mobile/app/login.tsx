// Entrar — o formulario agrupado do iOS: os dois campos num bloco so', com
// filete entre eles, e o botao preenchido embaixo.
//
// 21/12/2026 — o fundo ganha os dois circulos da linguagem do Vidro (na cor do
// tema, bem apagados, atras de tudo); o titulo usa a serifa no Papel; o cursor
// dos campos sai na cor do tema.
import { useState, useMemo, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, KeyboardAvoidingView, Platform, Alert, ScrollView, StyleSheet,
} from 'react-native';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { login, fraseDoErro, liberarDesvio } from '@/lib/api';
import { EchoLogo } from '@/components/EchoLogo';
import { Botao, Celula, Secao } from '@/components/ios';
import { tipo, espaco, useTema, useVisual, estiloTitulo, type Paleta } from '@/lib/theme';

export default function Login() {
  const c = useTema();
  const v = useVisual();
  const styles = useMemo(() => criarEstilos(c), [c]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const senhaRef = useRef<TextInput>(null);
  const qc = useQueryClient();

  // 🚨 Se o login sai de cena SEM ninguém entrar (o gesto de voltar, quando a
  //    sessão venceu dentro da Conta e as abas ficaram por baixo), a trava do
  //    desvio tem de soltar — senão o próximo 401 não traz mais o login de
  //    volta e a pessoa fica numa biblioteca vazia, sem como entrar.
  useEffect(() => () => liberarDesvio(), []);

  // 🚨 21/12/2026: o dono não conseguia entrar e a tela só dizia «Erro». Sem
  //    saber se era a senha, a rede ou o servidor, não há o que fazer. Cada
  //    causa tem a sua frase.
  async function onSubmit() {
    if (!email.trim() || !password) {
      Alert.alert('Faltou preencher', 'Escreva o e-mail e a senha.');
      return;
    }
    setLoading(true);
    try {
      await login(email.trim().toLowerCase(), password);
      // 🚨 Pode ser OUTRA pessoa entrando depois que a sessão venceu com o app
      //    aberto: as telas de baixo continuavam montadas, com a lista, o nome e
      //    o e-mail da conta anterior no cache (30 s e 5 min). Zera tudo e
      //    busca de novo, já com o token novo.
      qc.resetQueries();
      // O que ficou por baixo do login (as abas da sessão vencida) sai junto:
      // sem isto a pilha ficava com duas cópias das abas.
      if (router.canDismiss()) router.dismissAll();
      router.replace('/');
    } catch (e: any) {
      const st = e?.response?.status;
      if (!e?.response) {
        Alert.alert('Sem conexão', 'Não consegui falar com o servidor. Confira a internet e tente de novo.');
      } else if (st === 401 || st === 400) {
        Alert.alert('E-mail ou senha incorretos', 'Confira as letras maiúsculas e minúsculas da senha.');
      } else if (st === 429) {
        Alert.alert('Muitas tentativas', 'Espere um minuto e tente de novo.');
      } else {
        Alert.alert('Não deu certo', fraseDoErro(e, 'O servidor não respondeu como devia. Tente de novo.'));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.container}>
      {/* Enfeite, nao conteudo: fica atras do formulario e nao recebe toque. */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        <View style={[styles.circuloGrande, { backgroundColor: v.acento2 }]} />
        <View style={[styles.circuloPequeno, { backgroundColor: v.acento }]} />
      </View>
      <ScrollView contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled">
        <View style={styles.logoRow}>
          <EchoLogo size="lg" />
        </View>

        <Text style={[styles.title, estiloTitulo(v)]} accessibilityRole="header">Entrar</Text>
        <Text style={styles.subtitle}>Sua biblioteca persiste entre web e celular</Text>

        <Secao estilo={styles.campos}>
          <Celula>
            <View style={styles.campoLinha}>
              <Text style={styles.label}>E-mail</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                keyboardType="email-address"
                textContentType="username"
                autoComplete="email"
                placeholder="seu@email.com"
                placeholderTextColor={c.rotulo3}
                selectionColor={v.acento}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => senhaRef.current?.focus()}
                accessibilityLabel="E-mail"
                style={styles.input}
              />
            </View>
          </Celula>
          <Celula>
            <View style={styles.campoLinha}>
              <Text style={styles.label}>Senha</Text>
              <TextInput
                ref={senhaRef}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                textContentType="password"
                autoComplete="password"
                placeholder="Obrigatória"
                placeholderTextColor={c.rotulo3}
                selectionColor={v.acento}
                returnKeyType="go"
                accessibilityLabel="Senha"
                style={styles.input}
                onSubmitEditing={onSubmit}
              />
            </View>
          </Celula>
        </Secao>

        <Botao
          titulo="Entrar"
          rotulo="Entrar na sua conta"
          onPress={onSubmit}
          carregando={loading}
          cheio
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.fundo, overflow: 'hidden' },
  circuloGrande: {
    position: 'absolute', width: 360, height: 360, borderRadius: 180,
    top: -120, right: -140, opacity: 0.22,
  },
  circuloPequeno: {
    position: 'absolute', width: 260, height: 260, borderRadius: 130,
    top: '42%', left: -170, opacity: 0.1,
  },
  inner: { flexGrow: 1, justifyContent: 'center', padding: espaco.padrao, paddingVertical: espaco.heroi },
  logoRow: { alignItems: 'center', marginBottom: espaco.secao },
  // 🚨 26pt nao existe na escala da Apple. Title 1 = 28/34.
  title: { ...tipo.titulo1, color: c.rotulo, textAlign: 'center', marginBottom: espaco.micro },
  subtitle: { ...tipo.subtitulo, color: c.rotulo2, textAlign: 'center', marginBottom: espaco.secao },
  campos: { marginBottom: espaco.ar },
  campoLinha: { flexDirection: 'row', alignItems: 'center', gap: espaco.medio },
  label: { ...tipo.corpo, color: c.rotulo, width: 64 },
  // 🚨 Corpo e' 17pt: o padrao de leitura do iOS. 15 obrigava a apertar os
  //    olhos justamente onde se digita e-mail e senha.
  input: { ...tipo.corpo, flex: 1, color: c.rotulo, paddingVertical: 0, minHeight: 30 },
});
