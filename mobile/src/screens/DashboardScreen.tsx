import React, { useEffect } from 'react';
import { Alert, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { alertsApi, medsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { DoseWithMed } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { AnimalAvatar, Badge, Button, Card, Empty, ErrorView, Loading, Screen, Section, Stat, styles } from '../components/UI';
import { syncDoseAlerts } from '../services/localAlerts';
import { colors, spacing, type } from '../theme';
import { fmtDate, fmtDateTime, relative, SPECIES_EMOJI } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

function DoseRow({ dose, overdue }: { dose: DoseWithMed; overdue?: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigation<Nav>();
  const mark = useMutation({
    mutationFn: (status: 'TAKEN' | 'SKIPPED') => medsApi.markDose(dose.medication.animal.id, dose.medication.id, dose.id, status),
    onSuccess: () => {
      qc.invalidateQueries();
      syncDoseAlerts().catch(() => {});
    },
    onError: (e) => Alert.alert('Could not update dose', errorMessage(e)),
  });
  return (
    <Card onPress={() => nav.navigate('MedicationDetail', { animalId: dose.medication.animal.id, medicationId: dose.medication.id })}>
      <View style={styles.row}>
        <AnimalAvatar url={dose.medication.animal.profilePhotoUrl} species="OTHER" size={40} />
        <View style={{ flex: 1 }}>
          <Text style={type.h3}>{dose.medication.animal.name}</Text>
          <Text style={type.body}>{dose.medication.name} · {dose.medication.dosage}</Text>
          <Text style={[type.small, overdue && { color: colors.danger }]}>
            {fmtDateTime(dose.scheduledAt)} ({relative(dose.scheduledAt)}){dose.status === 'MISSED' ? ' · missed' : ''}
          </Text>
        </View>
      </View>
      <View style={[styles.row, { marginTop: spacing.md }]}>
        <Button small title="✓ Given" onPress={() => mark.mutate('TAKEN')} loading={mark.isPending} style={{ flex: 1 }} />
        <Button small variant="secondary" title="Skip" onPress={() => mark.mutate('SKIPPED')} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

export default function DashboardScreen() {
  const { user } = useAuth();
  const nav = useNavigation<Nav>();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: alertsApi.dashboard, refetchInterval: 60_000 });

  useEffect(() => {
    if (q.data) syncDoseAlerts().catch(() => {});
  }, [q.data]);

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const d = q.data!;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <Text style={type.h1}>Hello, {user?.name.split(' ')[0]} 👋</Text>
      <Text style={type.small}>{user?.farmName || 'Your farm'} · {new Date().toDateString()}</Text>

      <View style={[styles.row, { marginTop: spacing.lg }]}>
        <Stat label="Active animals" value={String(d.totals.active)} />
        <Stat label="Doses next 24h" value={String(d.dueDoses.length)} />
        <Stat label="Unread alerts" value={String(d.unreadNotifications)} />
      </View>
      {Object.keys(d.totals.bySpecies).length ? (
        <Text style={[type.small, { marginTop: spacing.sm }]}>
          {Object.entries(d.totals.bySpecies).map(([s, n]) => `${SPECIES_EMOJI[s]} ${n}`).join('   ')}
        </Text>
      ) : null}

      {d.overdueDoses.length ? (
        <Section title="⚠️ Overdue medicine">
          {d.overdueDoses.map((dose) => <DoseRow key={dose.id} dose={dose} overdue />)}
        </Section>
      ) : null}

      <Section title="💊 Medicine due (24h)">
        {d.dueDoses.length ? d.dueDoses.map((dose) => <DoseRow key={dose.id} dose={dose} />) : <Empty text="No doses due in the next 24 hours." />}
      </Section>

      {d.upcomingBirths.length ? (
        <Section title="🍼 Births in the next 30 days">
          {d.upcomingBirths.map((b) => (
            <Card key={b.id} onPress={() => nav.navigate('AnimalDetail', { animalId: b.animal.id, tab: 'Breeding' })}>
              <View style={styles.rowBetween}>
                <Text style={type.h3}>{b.animal.name}</Text>
                <Badge text={relative(b.expectedDueDate!)} color={colors.accent} />
              </View>
              <Text style={type.small}>Due {fmtDate(b.expectedDueDate)}</Text>
            </Card>
          ))}
        </Section>
      ) : null}

      <Section title="🔔 Upcoming reminders" action={<Button small variant="ghost" title="All" onPress={() => nav.navigate('Reminders')} />}>
        {d.reminders.length ? (
          d.reminders.map((r) => (
            <Card key={r.id}>
              <Text style={type.h3}>{r.title}</Text>
              <Text style={type.small}>{fmtDateTime(r.dueAt)} · {relative(r.dueAt)}</Text>
            </Card>
          ))
        ) : (
          <Empty text="No reminders this week." />
        )}
      </Section>

      <Section title="Recent activity">
        {d.recentActivity.length ? (
          d.recentActivity.map((a) => (
            <Card key={a.id} onPress={() => a.animal && nav.navigate('AnimalDetail', { animalId: a.animal.id, tab: 'Timeline' })}>
              <Text style={type.small}>{a.animal?.name} · {fmtDateTime(a.occurredAt)}</Text>
              <Text style={type.body}>{a.title}</Text>
            </Card>
          ))
        ) : (
          <Empty text="Add your first animal to get started." action={<Button title="Add animal" onPress={() => nav.navigate('AnimalForm', {})} />} />
        )}
      </Section>
    </Screen>
  );
}
