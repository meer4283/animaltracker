import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { alertsApi, authApi } from '../api/endpoints';
import { errorMessage, tokenStore } from '../api/client';
import type { Notification } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Chips, DateField, Empty, ErrorView, Field, Loading, Screen, Section, styles } from '../components/UI';
import { clearDoseAlerts, syncDoseAlerts } from '../services/localAlerts';
import { colors, spacing, type } from '../theme';
import { fmtDateTime, relative, titleCase } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const ICON: Record<Notification['type'], string> = {
  DOSE_DUE: '💊', DOSE_MISSED: '⏰', REMINDER: '🔔', HEALTH_ALERT: '🚨', AI_REPORT_READY: '🤖', WEIGHT_ALERT: '⚖️', SYSTEM: 'ℹ️',
};

export function AlertsScreen() {
  const nav = useNavigation<Nav>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => alertsApi.notifications(1), refetchInterval: 60_000 });
  const readAll = useMutation({ mutationFn: alertsApi.readAll, onSuccess: () => qc.invalidateQueries() });

  const open = async (n: Notification) => {
    if (!n.readAt) alertsApi.readNotification(n.id).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    const d = n.data || {};
    if (d.reportId) return nav.navigate('AiReport', { reportId: Number(d.reportId) });
    if (d.medicationId && n.animalId) return nav.navigate('MedicationDetail', { animalId: n.animalId, medicationId: Number(d.medicationId) });
    if (d.screen === 'Reminders') return nav.navigate('Reminders');
    if (n.animalId) {
      const tab = d.screen === 'Weight' ? 'Weight' : d.screen === 'Health' ? 'Health' : 'Overview';
      return nav.navigate('AnimalDetail', { animalId: n.animalId, tab });
    }
  };

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <View style={styles.rowBetween}>
        <Text style={type.h2}>Alerts {q.data?.unread ? `(${q.data.unread})` : ''}</Text>
        <View style={styles.row}>
          <Button small variant="ghost" title="Reminders" onPress={() => nav.navigate('Reminders')} />
          {q.data?.unread ? <Button small variant="secondary" title="Mark all read" onPress={() => readAll.mutate()} /> : null}
        </View>
      </View>
      {!q.data?.items.length ? <Empty text="No alerts yet. Medicine, reminder, health and AI alerts appear here." /> : null}
      {q.data?.items.map((n) => (
        <Card key={n.id} onPress={() => open(n)} style={!n.readAt ? { borderColor: colors.primary, borderWidth: 1 } : undefined}>
          <View style={styles.row}>
            <Text style={{ fontSize: 24 }}>{ICON[n.type]}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[type.h3, n.type === 'HEALTH_ALERT' && { color: colors.danger }]}>{n.title}</Text>
              <Text style={type.body}>{n.body}</Text>
              <Text style={type.small}>{fmtDateTime(n.createdAt)}</Text>
            </View>
          </View>
        </Card>
      ))}
    </Screen>
  );
}

const REMINDER_TYPES = ['VACCINATION', 'DEWORMING', 'WEIGH_IN', 'VET_VISIT', 'CUSTOM'] as const;

export function RemindersScreen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['reminders'], queryFn: () => alertsApi.reminders() });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<(typeof REMINDER_TYPES)[number]>('CUSTOM');
  const [due, setDue] = useState<Date | null>(new Date(Date.now() + 86400000));
  const [repeat, setRepeat] = useState('');
  const add = useMutation({
    mutationFn: () => alertsApi.addReminder({ title: title.trim(), type: kind, dueAt: due!.toISOString(), repeatDays: repeat ? Number(repeat) : null }),
    onSuccess: () => {
      setAdding(false); setTitle(''); setRepeat('');
      qc.invalidateQueries();
    },
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) => alertsApi.updateReminder(id, { status }),
    onSuccess: () => qc.invalidateQueries(),
  });

  if (q.isLoading) return <Loading />;
  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      {adding ? (
        <Card>
          <Field label="Title" value={title} onChangeText={setTitle} />
          <Chips label="Type" options={REMINDER_TYPES} value={kind} onChange={setKind} />
          <DateField label="Due" value={due} onChange={setDue} mode="datetime" />
          <Field label="Repeat every N days (optional)" value={repeat} onChangeText={setRepeat} keyboardType="number-pad" />
          <View style={[styles.row, { gap: spacing.sm }]}>
            <Button title="Save" style={{ flex: 1 }} loading={add.isPending} onPress={() => title.trim() && due && add.mutate()} />
            <Button title="Cancel" variant="ghost" style={{ flex: 1 }} onPress={() => setAdding(false)} />
          </View>
        </Card>
      ) : (
        <Button title="+ New reminder" onPress={() => setAdding(true)} />
      )}
      <Section title="Open reminders">
        {!q.data?.length ? <Empty text="No open reminders. Follow-ups from health and breeding records appear here automatically." /> : null}
        {q.data?.map((r) => (
          <Card key={r.id}>
            <View style={styles.rowBetween}>
              <Badge text={titleCase(r.type)} color={colors.info} />
              <Text style={[type.small, new Date(r.dueAt) < new Date() && { color: colors.danger }]}>{relative(r.dueAt)}</Text>
            </View>
            <Text style={[type.h3, { marginTop: 6 }]}>{r.title}</Text>
            {r.message ? <Text style={type.small}>{r.message}</Text> : null}
            <Text style={type.small}>{fmtDateTime(r.dueAt)}{r.animal ? ` · ${r.animal.name}` : ''}</Text>
            <View style={[styles.row, { marginTop: spacing.sm, gap: spacing.sm }]}>
              <Button small title="Done" onPress={() => update.mutate({ id: r.id, status: 'DONE' })} />
              <Button small variant="ghost" title="Dismiss" onPress={() => update.mutate({ id: r.id, status: 'DISMISSED' })} />
            </View>
          </Card>
        ))}
      </Section>
    </Screen>
  );
}

export function ProfileScreen() {
  const { user, signOut, setUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [farmName, setFarmName] = useState(user?.farmName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [pw, setPw] = useState({ current: '', next: '' });

  const save = useMutation({
    mutationFn: () => authApi.updateMe({ name: name.trim(), farmName: farmName.trim() || null, phone: phone.trim() || null }),
    onSuccess: (u) => { setUser(u); Alert.alert('Saved'); },
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });
  const changePw = useMutation({
    mutationFn: () => authApi.changePassword(pw.current, pw.next),
    onSuccess: async (t) => {
      await tokenStore.save(t);
      setPw({ current: '', next: '' });
      Alert.alert('Password changed', 'Other devices have been signed out.');
    },
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });

  return (
    <Screen>
      <Text style={type.h2}>{user?.name}</Text>
      <Text style={[type.small, { marginBottom: spacing.lg }]}>{user?.email} · {user?.role}</Text>
      <Field label="Name" value={name} onChangeText={setName} />
      <Field label="Farm name" value={farmName} onChangeText={setFarmName} />
      <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      <Button title="Save profile" onPress={() => save.mutate()} loading={save.isPending} />

      <Section title="Medicine alarms on this phone">
        <Button
          variant="secondary"
          title="Re-sync dose alarms"
          onPress={async () => {
            try {
              const n = await syncDoseAlerts();
              Alert.alert('Done', `${n} upcoming dose alarm(s) scheduled.`);
            } catch (e) {
              Alert.alert('Error', errorMessage(e));
            }
          }}
        />
      </Section>

      <Section title="Change password">
        <Field label="Current password" value={pw.current} onChangeText={(v) => setPw((p) => ({ ...p, current: v }))} secureTextEntry />
        <Field label="New password" value={pw.next} onChangeText={(v) => setPw((p) => ({ ...p, next: v }))} secureTextEntry />
        <Button variant="secondary" title="Change password" onPress={() => changePw.mutate()} loading={changePw.isPending} disabled={!pw.current || !pw.next} />
      </Section>

      <Button
        title="Log out"
        variant="danger"
        style={{ marginTop: spacing.xl }}
        onPress={async () => {
          await clearDoseAlerts().catch(() => {});
          await signOut();
        }}
      />
    </Screen>
  );
}
