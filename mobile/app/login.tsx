// Entrar — o formulario agrupado do iOS: os dois campos num bloco so', com
// filete entre eles, e o botao preenchido embaixo.
import { useState, useMemo, useRef } from 'react';
import {
  View, Text, TextInput, KeyboardAvoidingView, Platform, Alert, ScrollView, StyleSheet,
} from 'react-native';
import { router } from 'expo-router';
import { login, fraseDoErro } from '@/lib/api';
import { EchoLogo } from '@/components/EchoLogo';
import { Botao, Celula, Secao } from '@/components/ios';
import { tipo, espaco, useTema, type Paleta } from '@/lib/theme';

export default function Login() {
  const c = useTema();
  const styles = useMemo(() => criarEstilos(c), [c]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const senhaRef = useRef<TextInput>(null);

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
      <ScrollView contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled">
        <View style={styles.logoRow}>
          <EchoLogo size="lg" />
        </View>

        <Text style={styles.title} accessibilityRole="header">Entrar</Text>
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
  container: { flex: 1, backgroundColor: c.fundo },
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
