import { useState, useMemo } from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform, Alert, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { login, fraseDoErro } from '@/lib/api';
import { EchoLogo } from '@/components/EchoLogo';
import { tipo, espaco, raio, useTema, type Paleta } from '@/lib/theme';

export default function Login() {
  const c = useTema();
  const styles = useMemo(() => criarEstilos(c), [c]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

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
      <View style={styles.inner}>
        <View style={styles.logoRow}>
          <EchoLogo size="lg" />
        </View>

        <Text style={styles.title}>Entrar</Text>
        <Text style={styles.subtitle}>Sua biblioteca persiste entre web e celular</Text>

        <Text style={styles.label}>Email</Text>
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
          placeholderTextColor={c.mist}
          style={styles.input}
        />

        <Text style={styles.label}>Senha</Text>
        <TextInput
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          textContentType="password"
          autoComplete="password"
          placeholder="••••••••"
          placeholderTextColor={c.mist}
          style={styles.input}
          onSubmitEditing={onSubmit}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Entrar na sua conta"
          onPress={onSubmit}
          disabled={loading}
          style={({ pressed }) => [styles.btn, { opacity: pressed || loading ? 0.85 : 1 }]}
        >
          {loading ? <ActivityIndicator color={c.snow} /> : (
            <Text style={styles.btnText}>Continuar</Text>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const criarEstilos = (c: Paleta) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.snow },
  // 🚨 24 e' a grade; 28 nao era multiplo de 4 nem de 8.
  inner: { flex: 1, justifyContent: 'center', padding: espaco.ar },
  logoRow: { marginBottom: espaco.heroi },
  // 🚨 26pt nao existe na escala da Apple. Title 1 = 28/34.
  title: { ...tipo.titulo1, color: c.ink, letterSpacing: -0.5, marginBottom: espaco.micro },
  subtitle: { ...tipo.nota, color: c.slate, marginBottom: espaco.ar },
  label: { ...tipo.legenda, fontWeight: '600', color: c.charcoal, marginBottom: espaco.micro },
  input: {
    backgroundColor: c.white,
    color: c.ink,
    // 🚨 Corpo e' 17pt: o padrao de leitura do iOS. 15 obrigava a apertar os
    //    olhos justamente onde se digita e-mail e senha.
    ...tipo.corpo,
    paddingHorizontal: espaco.padrao, paddingVertical: espaco.medio,
    borderRadius: raio.medio,
    marginBottom: espaco.padrao,
    borderWidth: 1, borderColor: c.border,
  },
  btn: {
    backgroundColor: c.ink,
    minHeight: 50,
    borderRadius: raio.medio,
    alignItems: 'center', justifyContent: 'center',
    marginTop: espaco.pequeno,
  },
  btnText: { ...tipo.destaque, color: c.snow },
});
