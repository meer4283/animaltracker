import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { errorMessage } from '../api/client';
import { Button, Field, Screen } from '../components/UI';
import { colors, spacing, type } from '../theme';
import type { ScreenProps } from '../navigation/types';

function Header({ subtitle }: { subtitle: string }) {
  return (
    <View style={{ alignItems: 'center', marginTop: 48, marginBottom: 32 }}>
      <Text style={{ fontSize: 56 }}>🐄</Text>
      <Text style={type.h1}>Animal Tracker</Text>
      <Text style={[type.small, { marginTop: 6, textAlign: 'center' }]}>{subtitle}</Text>
    </View>
  );
}

export function LoginScreen({ navigation }: ScreenProps<'Login'>) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!email || !password) return Alert.alert('Missing details', 'Enter your email and password.');
    setLoading(true);
    try {
      await signIn(email.trim(), password);
    } catch (e) {
      Alert.alert('Login failed', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header subtitle="Health, growth, medicine and breeding records for every animal - with AI vet experts." />
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={submit} />
      <Button title="Log in" onPress={submit} loading={loading} />
      <Button title="Create an account" variant="ghost" onPress={() => navigation.navigate('Register')} style={{ marginTop: spacing.sm }} />
    </Screen>
  );
}

export function RegisterScreen() {
  const { signUp } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '', farmName: '', phone: '' });
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setLoading(true);
    try {
      await signUp({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        farmName: form.farmName.trim() || undefined,
        phone: form.phone.trim() || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    } catch (e) {
      Alert.alert('Sign up failed', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header subtitle="Create your farm account" />
      <Field label="Full name" value={form.name} onChangeText={set('name')} />
      <Field label="Email" value={form.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" />
      <Field label="Password (8+ chars, letters and numbers)" value={form.password} onChangeText={set('password')} secureTextEntry />
      <Field label="Farm name (optional)" value={form.farmName} onChangeText={set('farmName')} />
      <Field label="Phone (optional)" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
      <Button title="Create account" onPress={submit} loading={loading} />
      <Text style={[type.small, { textAlign: 'center', marginTop: spacing.lg, color: colors.muted }]}>
        Your data is private to your account.
      </Text>
    </Screen>
  );
}
