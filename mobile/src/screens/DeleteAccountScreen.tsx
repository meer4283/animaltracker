/**
 * Delete your account (Profile → Delete account). Shows what goes, asks for
 * the password and a final confirmation, then signs out.
 */
import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery } from '@tanstack/react-query';
import { authApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { BackBar, Button, Card, ErrorView, Loading, RichTitle, Screen, Section, styles } from '../components/UI';
import { PasswordField } from '../components/AuthInputs';
import { Icon } from '../components/Icon';
import { clearDoseAlerts } from '../services/localAlerts';
import { colors, spacing, type } from '../theme';
import type { RootStackParamList } from '../navigation/types';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Line({ text }: { text: string }) {
  return (
    <View style={[styles.rowCenter, { marginBottom: 6 }]}>
      <Icon name="close-circle" size={16} color={colors.danger} />
      <Text style={[type.body, { marginLeft: spacing.sm, flexShrink: 1 }]}>{text}</Text>
    </View>
  );
}

export function DeleteAccountScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, signOut } = useAuth();
  const q = useQuery({ queryKey: ['deletion-summary'], queryFn: authApi.deletionSummary });
  const [password, setPassword] = useState('');

  const del = useMutation({
    mutationFn: () => authApi.deleteAccount(password),
    onSuccess: async () => {
      await clearDoseAlerts().catch(() => {});
      await signOut().catch(() => {});
      Alert.alert('Account deleted', 'Your account and data were deleted. We sent a confirmation to your email.');
    },
    onError: (e) => Alert.alert('Not deleted', errorMessage(e)),
  });

  const confirm = () =>
    Alert.alert('Delete your account?', 'This permanently deletes your account and the data listed. It can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete forever', style: 'destructive', onPress: () => del.mutate() },
    ]);

  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const s = q.data;
  const f = s.farm;

  return (
    <Screen>
      <BackBar onBack={() => nav.goBack()} />
      <RichTitle text={'Delete your\n**account**'} size={32} />
      <Text style={[type.small, { marginTop: spacing.sm }]}>{user?.email}</Text>

      <Section title="What gets deleted">
        <Card tone="pink">
          <Line text="Your account, sign-ins on every phone, reminders, alarms and AI chats" />
          {s.hasFarmData ? (
            <>
              <Line text={`Your farm: ${plural(f.animals, 'animal')}, ${plural(f.flocks, 'flock')} and all their records`} />
              <Line text={`${plural(f.expenses, 'cost entry', 'cost entries')}, stock and regular payments`} />
              <Line text={`Photos, videos, receipts${f.documents ? ` and ${plural(f.documents, 'uploaded guide')}` : ''}`} />
            </>
          ) : null}
          {s.teamMembers.length ? (
            <Line text={`${s.teamMembers.join(', ')} will lose access to your farm`} />
          ) : null}
        </Card>
        {s.memberOf.length ? (
          <Card tone="sky">
            <Text style={type.body}>
              You'll leave {s.memberOf.join(', ')}. The records you entered there stay with the farm owner.
            </Text>
          </Card>
        ) : null}
        <Text style={[type.tiny, { marginTop: spacing.sm }]}>
          This can’t be undone. Want a copy of your costs first? Export each month to Excel from the Farm tab before deleting.
        </Text>
      </Section>

      {s.blocked ? (
        <Card tone="peach">
          <Text style={type.body}>{s.blocked}</Text>
        </Card>
      ) : (
        <Section title="Confirm">
          <PasswordField label="Your password" value={password} onChangeText={setPassword} autoComplete="current-password" />
          <Button title="Delete my account" icon="trash-outline" variant="danger" disabled={!password} loading={del.isPending} onPress={confirm} />
          <Button title="Keep my account" variant="ghost" style={{ marginTop: spacing.sm }} onPress={() => nav.goBack()} />
        </Section>
      )}
    </Screen>
  );
}
