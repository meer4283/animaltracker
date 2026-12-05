import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutLeft, FadeOutUp, LinearTransition } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiApi, alertsApi, authApi, teamApi } from '../api/endpoints';
import { isPushConfigured, registerPush } from '../services/push';
import { errorMessage, tokenStore } from '../api/client';
import type { Language, Notification } from '../api/types';
import { AccountSwitcher } from '../components/Accounts';
import { useAuth } from '../auth/AuthContext';
import {
  BackBar, Badge, Button, Card, Chips, DateField, Empty, ErrorView, FadeIn, Field, IconButton, Loading, PressableScale, RichTitle,
  Screen, Section, SegmentTabs, TopBar, styles,
} from '../components/UI';
import { Icon, IonName } from '../components/Icon';
import { ProviderSwitch } from '../components/ProviderSwitch';
import { PasswordField, PasswordStrength } from '../components/AuthInputs';
import { VerifyEmailBanner } from './AccountScreens';
import { validatePassword } from '../utils/validation';
import { CURRENCIES } from '../utils/money';
import { clearDoseAlerts, syncAlarms } from '../services/localAlerts';
import { AlarmSettings, SmartRoutine } from './RoutineScreens';
import { colors, spacing, Tone, toneStrong, type } from '../theme';
import { fmtDateTime, relative, titleCase } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const KIND: Record<Notification['type'], { icon: IonName; tone: Tone }> = {
  DOSE_DUE: { icon: 'medkit-outline', tone: 'lavender' },
  DOSE_MISSED: { icon: 'alarm-outline', tone: 'pink' },
  REMINDER: { icon: 'calendar-outline', tone: 'sky' },
  HEALTH_ALERT: { icon: 'warning-outline', tone: 'pink' },
  AI_REPORT_READY: { icon: 'sparkles-outline', tone: 'lime' },
  WEIGHT_ALERT: { icon: 'trending-down-outline', tone: 'peach' },
  SYSTEM: { icon: 'information-circle-outline', tone: 'white' },
  WEATHER_ALERT: { icon: 'partly-sunny-outline', tone: 'sky' },
  STOCK_ALERT: { icon: 'cube-outline', tone: 'peach' },
};

export function AlertsScreen() {
  const nav = useNavigation<Nav>();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => alertsApi.notifications(1), refetchInterval: 60_000 });
  const readAll = useMutation({ mutationFn: alertsApi.readAll, onSuccess: () => qc.invalidateQueries() });

  const open = async (n: Notification) => {
    if (!n.readAt) alertsApi.readNotification(n.id).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    const d = n.data || {};
    if (d.screen === 'InventoryItem' && d.itemId) return nav.navigate('InventoryItem', { itemId: Number(d.itemId) });
    if (d.screen === 'Weather') return nav.navigate('Weather', { ownerId: d.ownerId ? Number(d.ownerId) : undefined });
    if (d.kind === 'INVITATION') return nav.navigate('JoinTeam', {});
    if (d.kind === 'TEAM_JOINED') return nav.navigate('Team');
    if (d.reportId) return nav.navigate('AiReport', { reportId: Number(d.reportId) });
    if (d.medicationId && n.animalId) return nav.navigate('MedicationDetail', { animalId: n.animalId, medicationId: Number(d.medicationId) });
    if (d.screen === 'Reminders') return nav.navigate('Reminders');
    if (d.screen === 'Flock' && d.flockId) return nav.navigate('Flock', { flockId: Number(d.flockId) });
    if (d.screen === 'Recurring') return nav.navigate('Tabs', { screen: 'Farm' } as never);
    if (n.animalId) {
      const tab = d.screen === 'Weight' ? 'Weight' : d.screen === 'Health' ? 'Health' : 'Overview';
      return nav.navigate('AnimalDetail', { animalId: n.animalId, tab });
    }
  };

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const items = (q.data?.items || []).filter((n) => filter === 'ALL' || !n.readAt);

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <TopBar
        left={<IconButton icon="chevron-back" variant="dark" onPress={() => nav.goBack()} accessibilityLabel="Back" />}
        right={
          <>
            <IconButton icon="calendar-outline" onPress={() => nav.navigate('Reminders')} accessibilityLabel="Reminders" />
            {q.data?.unread ? <Button small variant="secondary" icon="checkmark-done" title="Read all" onPress={() => readAll.mutate()} style={{ height: 48, backgroundColor: colors.blush }} /> : null}
          </>
        }
      />
      <FadeIn><RichTitle text={'Stay on top of\nevery **alert**'} size={32} /></FadeIn>
      <FadeIn index={1} style={{ marginVertical: spacing.lg }}>
        <SegmentTabs options={['ALL', 'UNREAD'] as const} value={filter} onChange={setFilter} counts={{ ALL: q.data?.meta.total, UNREAD: q.data?.unread }} />
      </FadeIn>
      {!items.length ? <Empty icon="notifications-off-outline" text="Nothing here. Medicine, reminder, health and AI alerts show up here." /> : null}
      {items.map((n, i) => {
        const k = KIND[n.type];
        return (
          <Animated.View key={n.id} layout={LinearTransition.springify()} exiting={FadeOutLeft}>
            <Card index={i} tone={n.readAt ? 'white' : k.tone} onPress={() => open(n)}>
              <View style={[styles.row, { alignItems: 'flex-start' }]}>
                <View style={[styles.iconCircle, { backgroundColor: n.readAt ? colors.soft : colors.white }]}>
                  <Icon name={k.icon} size={18} color={n.type === 'HEALTH_ALERT' ? colors.danger : colors.ink} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.rowBetween}>
                    <Text style={[type.h3, { flex: 1 }]} numberOfLines={2}>{n.title}</Text>
                    {!n.readAt ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ink, marginLeft: 8 }} /> : null}
                  </View>
                  <Text style={[type.small, { color: colors.text, marginTop: 4 }]}>{n.body}</Text>
                  <Text style={[type.tiny, { marginTop: 6 }]}>{relative(n.createdAt)} · {fmtDateTime(n.createdAt)}</Text>
                </View>
              </View>
            </Card>
          </Animated.View>
        );
      })}
    </Screen>
  );
}

const REMINDER_TYPES = ['VACCINATION', 'DEWORMING', 'WEIGH_IN', 'VET_VISIT', 'CUSTOM'] as const;

export function RemindersScreen() {
  const nav = useNavigation<Nav>();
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
      setAdding(false);
      setTitle('');
      setRepeat('');
      qc.invalidateQueries().then(() => syncAlarms()).catch(() => {});
    },
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) => alertsApi.updateReminder(id, { status }),
    onSuccess: async () => {
      await qc.invalidateQueries();
      syncAlarms().catch(() => {});
    },
  });

  if (q.isLoading) return <Loading />;
  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar onBack={() => nav.goBack()} right={!adding ? <IconButton icon="add" variant="dark" onPress={() => setAdding(true)} accessibilityLabel="New reminder" /> : undefined} />
      <FadeIn><RichTitle text={'Your **reminders**,\nnothing forgotten'} size={32} /></FadeIn>
      {adding ? (
        <Animated.View entering={FadeInDown.springify()} exiting={FadeOutUp}>
          <Card tone="lavender" style={{ marginTop: spacing.lg }}>
            <Field label="Title" value={title} onChangeText={setTitle} />
            <Chips label="Type" options={REMINDER_TYPES} value={kind} onChange={setKind} />
            <DateField label="Due" value={due} onChange={setDue} mode="datetime" />
            <Field label="Repeat every N days (optional)" value={repeat} onChangeText={setRepeat} keyboardType="number-pad" />
            <View style={styles.row}>
              <Button title="Save" style={{ flex: 1 }} loading={add.isPending} onPress={() => title.trim() && due && add.mutate()} />
              <Button title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setAdding(false)} />
            </View>
          </Card>
        </Animated.View>
      ) : null}
      {!adding ? <SmartRoutine /> : null}
      <Section title="Open">
        {!q.data?.length ? <Empty icon="calendar-outline" text="No open reminders. Follow-ups from health and breeding records appear here automatically." /> : null}
        {q.data?.map((r, i) => {
          const overdue = new Date(r.dueAt) < new Date();
          return (
            <Animated.View key={r.id} layout={LinearTransition.springify()} exiting={FadeOutLeft}>
              <Card index={i} tone={overdue ? 'pink' : i % 2 ? 'sky' : 'lime'}>
                <View style={styles.rowBetween}>
                  <Badge text={r.source === 'ROUTINE' ? (r.repeatDays === 7 ? 'Weekly routine' : 'Daily routine') : titleCase(r.type)} />
                  <Text style={[type.tiny, overdue && { color: colors.danger, fontWeight: '700' }]}>{relative(r.dueAt)}</Text>
                </View>
                <Text style={[type.h2, { marginTop: spacing.md }]}>{r.title}</Text>
                {r.message ? <Text style={[type.small, { color: colors.text }]}>{r.message}</Text> : null}
                <Text style={[type.tiny, { marginTop: 4 }]}>{fmtDateTime(r.dueAt)}{r.animal ? ` · ${r.animal.name}` : ''}{r.repeatDays ? ` · repeats every ${r.repeatDays === 1 ? 'day' : `${r.repeatDays} days`}` : ''}</Text>
                <View style={[styles.row, { marginTop: spacing.lg }]}>
                  <Button small title={r.repeatDays && r.status === 'PENDING' ? 'Done, next one' : 'Done'} icon="checkmark" onPress={() => update.mutate({ id: r.id, status: 'DONE' })} />
                  <Button small variant="outline" title={r.repeatDays ? 'Stop repeating' : 'Dismiss'} onPress={() => update.mutate({ id: r.id, status: 'DISMISSED' })} />
                </View>
              </Card>
            </Animated.View>
          );
        })}
      </Section>
    </Screen>
  );
}

function MenuRow({ icon, label, hint, tone, onPress, right, index }: { icon: IonName; label: string; hint?: string; tone: Tone; onPress: () => void; right?: React.ReactNode; index: number }) {
  return (
    <FadeIn index={index}>
      <PressableScale onPress={onPress} scaleTo={0.98} style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 22, padding: spacing.md, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
        <View style={[styles.iconCircle, { backgroundColor: toneStrong[tone] }]}><Icon name={icon} size={18} /></View>
        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <Text style={type.body}>{label}</Text>
          {hint ? <Text style={type.tiny}>{hint}</Text> : null}
        </View>
        {right}
        <Icon name="chevron-forward" size={16} color={colors.muted} />
      </PressableScale>
    </FadeIn>
  );
}

const FALLBACK_LANGUAGES: Language[] = [
  { code: 'en', name: 'English', native: 'English', rtl: false },
  { code: 'ur', name: 'Urdu', native: 'اردو', rtl: true },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', rtl: false },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ / پنجابی', rtl: false },
  { code: 'ar', name: 'Arabic', native: 'العربية', rtl: true },
];

export function ProfileScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, signOut, setUser } = useAuth();
  const team = useQuery({ queryKey: ['team'], queryFn: teamApi.overview });
  const experts = useQuery({ queryKey: ['experts'], queryFn: aiApi.experts, staleTime: 5 * 60_000 });
  const langs = experts.data?.languages?.length ? experts.data.languages : FALLBACK_LANGUAGES;
  const [name, setName] = useState(user?.name || '');
  const [farmName, setFarmName] = useState(user?.farmName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [pw, setPw] = useState({ current: '', next: '' });

  const save = useMutation({
    mutationFn: () => authApi.updateMe({ name: name.trim(), farmName: farmName.trim() || null, phone: phone.trim() || null }),
    onSuccess: (u) => {
      setUser(u);
      Alert.alert('Saved');
    },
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
  const initials = (user?.name || '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  return (
    <Screen>
      <TopBar left={<IconButton icon="person" variant="dark" />} right={<IconButton icon="log-out-outline" onPress={async () => { await clearDoseAlerts().catch(() => {}); await signOut(); }} accessibilityLabel="Log out" />} />
      <FadeIn>
        <Card tone="peach">
          <View style={styles.row}>
            <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: colors.white, fontSize: 22, fontWeight: '700' }}>{initials}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={type.h2}>{user?.name}</Text>
              <Text style={[type.small, { color: colors.text }]}>{user?.email}</Text>
              <View style={{ marginTop: 6 }}><Badge text={titleCase(user?.role || 'OWNER')} /></View>
            </View>
          </View>
        </Card>
      </FadeIn>

      <VerifyEmailBanner onPress={() => nav.navigate('VerifyEmail')} />

      <Section title="Accounts">
        <AccountSwitcher />
      </Section>

      <Section title="Team & account">
        <MenuRow
          index={0}
          icon="people-outline"
          tone="lavender"
          label="Team & sharing"
          hint={team.data ? `${team.data.members.length} member(s) · ${team.data.invitations.length} pending invite(s)` : 'Invite people and set permissions'}
          onPress={() => nav.navigate('Team')}
        />
        <MenuRow
          index={1}
          icon="key-outline"
          tone="lime"
          label="Join a farm"
          hint={team.data?.farms.length ? `Member of ${team.data.farms.length} farm(s)` : 'Use an invite code'}
          onPress={() => nav.navigate('JoinTeam', {})}
        />
        <MenuRow
          index={2}
          icon="mail-outline"
          tone="peach"
          label="Email alerts"
          hint={!user?.emailVerified ? 'Verify your email to turn on' : user?.emailAlerts ? 'On' : 'Off'}
          onPress={() => nav.navigate('EmailAlerts')}
        />
        <MenuRow
          index={3}
          icon="partly-sunny-outline"
          tone="sky"
          label="Farm location & weather"
          hint={user?.farmLocation || 'Set it for heat & cold advice'}
          onPress={() => nav.navigate(user?.farmLocation ? 'Weather' : 'FarmLocation')}
        />
        <MenuRow
          index={4}
          icon="library-outline"
          tone="lime"
          label="AI knowledge base"
          hint="Upload care guides the AI answers from"
          onPress={() => nav.navigate('Knowledge')}
        />
        {user?.role === 'ADMIN' ? (
          <MenuRow index={5} icon="shield-outline" tone="sky" label="User management" hint="Admin: accounts, roles, access" onPress={() => nav.navigate('AdminUsers')} />
        ) : null}
      </Section>

      <Section title="AI provider">
        <ProviderSwitch />
      </Section>

      <Section title="Assistant language">
        <Text style={[type.small, { marginBottom: spacing.sm }]}>
          AI answers, briefs and the voice assistant use this language. Speak to it in the same language.
        </Text>
        <Chips
          options={langs.map((l) => l.code)}
          labels={Object.fromEntries(langs.map((l) => [l.code, l.code === 'en' ? 'English' : `${l.native} · ${l.name}`]))}
          value={user?.language || 'en'}
          onChange={(code) => authApi.updateMe({ language: code }).then(setUser).catch((e) => Alert.alert('Error', errorMessage(e)))}
        />
        {experts.data && !experts.data.voice ? (
          <Text style={type.tiny}>Voice questions need an OpenAI key on the server; typed chat works in every language.</Text>
        ) : null}
      </Section>

      <Section title="Profile">
        <Field label="Name" value={name} onChangeText={setName} />
        <Field label="Farm name" value={farmName} onChangeText={setFarmName} />
        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Chips
          label="Currency for farm costs"
          options={[...new Set([...CURRENCIES, user?.currency || 'USD'])]}
          labels={Object.fromEntries([...CURRENCIES, user?.currency || 'USD'].map((c) => [c, c]))}
          value={user?.currency || 'USD'}
          onChange={(c) => authApi.updateMe({ currency: c }).then(setUser).catch((e) => Alert.alert('Error', errorMessage(e)))}
        />
        <Button title="Save profile" onPress={() => save.mutate()} loading={save.isPending} />
      </Section>

      <AlarmSettings />

      <Section title="Push notifications">
        <Card tone="sky">
          <Text style={[type.body, { marginBottom: spacing.md }]}>
            {isPushConfigured()
              ? 'Alerts (doses, health, weather, low stock) arrive on this phone even when the app is closed.'
              : 'Push is not set up in this build yet (Firebase config file missing). In-app alerts and email still work.'}
          </Text>
          <Button
            variant="outline"
            icon="notifications-outline"
            title="Send test notification"
            disabled={!isPushConfigured()}
            onPress={async () => {
              try {
                await registerPush();
                const r = await authApi.testPush();
                Alert.alert('Sent', `Delivered to ${r.delivered} of ${r.devices} phone(s). It can take a few seconds.`);
              } catch (e) {
                Alert.alert('Push test', errorMessage(e));
              }
            }}
          />
        </Card>
      </Section>

      <Section title="Security">
        <PasswordField label="Current password" value={pw.current} onChangeText={(v) => setPw((p) => ({ ...p, current: v }))} autoComplete="current-password" />
        <PasswordField label="New password" value={pw.next} onChangeText={(v) => setPw((p) => ({ ...p, next: v }))} autoComplete="new-password" />
        <PasswordStrength password={pw.next} email={user?.email} />
        <Button variant="outline" icon="lock-closed-outline" title="Change password" onPress={() => changePw.mutate()} loading={changePw.isPending} disabled={!pw.current || !!validatePassword(pw.next, user?.email)} />
      </Section>

      <Button
        title="Log out"
        icon="log-out-outline"
        variant="danger"
        style={{ marginTop: spacing.xxl }}
        onPress={async () => {
          await clearDoseAlerts().catch(() => {});
          await signOut();
        }}
      />
      <Button title="Delete account" icon="trash-outline" variant="ghost" style={{ marginTop: spacing.md }} onPress={() => nav.navigate('DeleteAccount')} />
    </Screen>
  );
}
