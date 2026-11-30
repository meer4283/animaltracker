import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import Animated, { FadeOutLeft, LinearTransition } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { alertsApi, medsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { DoseWithMed } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import {
  Badge, Button, Card, Empty, ErrorView, FadeIn, IconButton, Loading, MetricCard, RichTitle, Screen, Section,
  SegmentTabs, Tile, TopBar, styles,
} from '../components/UI';
import StackedBarChart from '../components/StackedBarChart';
import { MIcon, SPECIES_ICON } from '../components/Icon';
import { syncDoseAlerts } from '../services/localAlerts';
import { VerifyEmailBanner } from './AccountScreens';
import { WeatherCard } from './WeatherScreens';
import { colors, spacing, type } from '../theme';
import { fmtDate, fmtDateTime, relative, titleCase } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
};

function DoseCard({ dose, overdue, index }: { dose: DoseWithMed; overdue?: boolean; index: number }) {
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
    <Animated.View layout={LinearTransition.springify()} exiting={FadeOutLeft}>
      <Card
        tone={overdue ? 'pink' : 'white'}
        index={index}
        onPress={() => nav.navigate('MedicationDetail', { animalId: dose.medication.animal.id, medicationId: dose.medication.id })}
      >
        <View style={styles.row}>
          <View style={[styles.iconCircle, { width: 48, height: 48, borderRadius: 24, backgroundColor: overdue ? colors.white : colors.lime }]}>
            <MIcon name="pill" size={22} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={type.h3}>{dose.medication.name}</Text>
            <Text style={type.small}>{dose.medication.animal.name} · {dose.medication.dosage}</Text>
          </View>
          <Badge text={overdue ? 'Overdue' : relative(dose.scheduledAt)} color={overdue ? colors.danger : colors.ink} />
        </View>
        <Text style={[type.small, { marginTop: spacing.md }]}>{fmtDateTime(dose.scheduledAt)}</Text>
        <View style={[styles.row, { marginTop: spacing.md }]}>
          <Button small title="Given" icon="checkmark" onPress={() => mark.mutate('TAKEN')} loading={mark.isPending} style={{ flex: 1 }} />
          <Button small variant="outline" title="Skip" onPress={() => mark.mutate('SKIPPED')} style={{ flex: 1 }} />
        </View>
      </Card>
    </Animated.View>
  );
}

export default function DashboardScreen() {
  const { user } = useAuth();
  const nav = useNavigation<Nav>();
  const [view, setView] = useState<'TODAY' | 'HERD' | 'BREEDING'>('TODAY');
  const q = useQuery({ queryKey: ['dashboard'], queryFn: alertsApi.dashboard, refetchInterval: 60_000 });

  useEffect(() => {
    if (q.data) syncDoseAlerts().catch(() => {});
  }, [q.data]);

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const d = q.data!;
  // Older API builds don't send doseStats; render zeros instead of crashing.
  const doseStats = d.doseStats ?? { days: [], today: { date: '', taken: 0, skipped: 0, missed: 0, pending: 0, total: 0 } };
  const today = doseStats.today;
  const doneToday = today.taken + today.skipped;
  const totalAnimals = Object.values(d.totals.byStatus).reduce((s, n) => s + n, 0);
  const chartData = doseStats.days.map((day) => ({
    label: new Date(day.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
    values: [day.taken, day.missed + day.skipped],
    tooltip: day.taken + day.missed + day.skipped ? `${Math.round((day.taken / (day.taken + day.missed + day.skipped)) * 100)}%` : '–',
  }));

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <TopBar
        left={<IconButton icon="menu" variant="dark" onPress={() => nav.navigate('Tabs', { screen: 'Profile' } as never)} accessibilityLabel="Menu" />}
        right={
          <>
            <IconButton icon="notifications-outline" badge={d.unreadNotifications} onPress={() => nav.navigate('Alerts')} />
            <Button small variant="secondary" title="New animal" icon="add" onPress={() => nav.navigate('AnimalForm', {})} style={{ height: 48, backgroundColor: colors.blush }} />
          </>
        }
      />
      <FadeIn>
        <RichTitle text={`Good **${greeting()}**,\n${user?.name.split(' ')[0]} at **${user?.farmName || 'the farm'}**`} size={32} />
      </FadeIn>

      <View style={{ marginTop: spacing.xl }}>
        <VerifyEmailBanner onPress={() => nav.navigate('VerifyEmail')} />
        <WeatherCard index={1} />
      </View>

      <FadeIn index={1} style={{ marginBottom: spacing.lg }}>
        <SegmentTabs
          options={['TODAY', 'HERD', 'BREEDING'] as const}
          value={view}
          onChange={setView}
          counts={{ TODAY: today.total, HERD: d.totals.active, BREEDING: d.upcomingBirths.length }}
        />
      </FadeIn>

      {view === 'TODAY' ? (
        <>
          <MetricCard
            index={2}
            icon="medkit-outline"
            title="Doses today"
            tone="lavender"
            value={doneToday}
            suffix={`/ ${today.total}`}
            pill={today.total ? `${Math.round((doneToday / today.total) * 100)}% done` : 'No doses'}
            meter={{ value: doneToday, max: Math.max(today.total, 1) }}
            onPress={() => setView('TODAY')}
          />
          <MetricCard
            index={3}
            icon="alert-circle-outline"
            title="Needs attention"
            tone="sky"
            value={d.overdueDoses.length + d.reminders.filter((r) => new Date(r.dueAt) < new Date()).length}
            suffix="items"
            pill={d.overdueDoses.length ? `${d.overdueDoses.length} overdue` : 'All clear'}
            meter={{ value: d.overdueDoses.length, max: Math.max(8, d.overdueDoses.length) }}
          />
        </>
      ) : view === 'HERD' ? (
        <>
          <MetricCard
            index={2}
            icon="paw-outline"
            title="Active animals"
            tone="mint"
            value={d.totals.active}
            suffix={`/ ${totalAnimals} total`}
            pill={totalAnimals ? `${Math.round((d.totals.active / totalAnimals) * 100)}% active` : 'Empty'}
            meter={{ value: d.totals.active, max: Math.max(totalAnimals, 1) }}
            onPress={() => nav.navigate('Tabs', { screen: 'Animals' } as never)}
          />
          <FadeIn index={3}>
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {Object.entries(d.totals.bySpecies).map(([s, n]) => (
                <View key={s} style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: colors.border }]}>
                  <MIcon name={SPECIES_ICON[s]} size={18} />
                  <Text style={[type.body, { marginLeft: 6 }]}>{titleCase(s)} <Text style={{ fontWeight: '700' }}>{n}</Text></Text>
                </View>
              ))}
            </View>
          </FadeIn>
        </>
      ) : (
        <>
          {d.upcomingBirths.length ? (
            d.upcomingBirths.map((b, i) => (
              <Card key={b.id} tone="peach" index={i + 2} onPress={() => nav.navigate('AnimalDetail', { animalId: b.animal.id, tab: 'Breeding' })}>
                <View style={styles.rowBetween}>
                  <View style={styles.rowCenter}>
                    <View style={styles.iconCircle}><MIcon name="baby-carriage" size={20} /></View>
                    <Text style={[type.h3, { marginLeft: spacing.md }]}>{b.animal.name}</Text>
                  </View>
                  <Badge text={relative(b.expectedDueDate!)} />
                </View>
                <Text style={[type.small, { marginTop: spacing.md }]}>Expected {fmtDate(b.expectedDueDate)}</Text>
              </Card>
            ))
          ) : (
            <Empty icon="heart-outline" text="No births expected in the next 30 days." />
          )}
        </>
      )}

      <FadeIn index={4}>
        <Card style={{ marginTop: spacing.sm }}>
          <View style={[styles.rowBetween, { marginBottom: spacing.lg }]}>
            <Text style={type.h2}>Statistics</Text>
            <Badge text="7 days" light />
          </View>
          <StackedBarChart
            data={chartData}
            seriesColors={[colors.skyStrong, colors.pinkStrong]}
            legend={['Given', 'Missed / skipped']}
            height={180}
            max={Math.max(4, Math.ceil(Math.max(0, ...chartData.map((c) => c.values[0] + c.values[1])) / 4) * 4)}
            yTicks={4}
          />
        </Card>
      </FadeIn>

      {d.overdueDoses.length ? (
        <Section title="Overdue">
          {d.overdueDoses.map((dose, i) => <DoseCard key={dose.id} dose={dose} overdue index={i} />)}
        </Section>
      ) : null}

      <Section title="Due in 24h">
        {d.dueDoses.length ? d.dueDoses.map((dose, i) => <DoseCard key={dose.id} dose={dose} index={i} />) : <Empty icon="checkmark-done-outline" text="No medicine due in the next 24 hours." />}
      </Section>

      <Section title="Recommended for you">
        <View style={[styles.row, { alignItems: 'stretch' }]}>
          <Tile index={0} icon="sparkles-outline" label="AI Vet" tone="pink" onPress={() => nav.navigate('Tabs', { screen: 'Assistant' } as never)} />
          <Tile index={1} icon="calendar-outline" label="Reminders" tone="sky" onPress={() => nav.navigate('Reminders')} />
        </View>
      </Section>

      <Section title="Recent activity">
        {d.recentActivity.length ? (
          d.recentActivity.slice(0, 6).map((a, i) => (
            <Card key={a.id} index={i} onPress={() => a.animal && nav.navigate('AnimalDetail', { animalId: a.animal.id, tab: 'Timeline' })} style={{ paddingVertical: 16 }}>
              <View style={styles.row}>
                <View style={[styles.iconCircle, { backgroundColor: colors.soft }]}>
                  <MIcon name="history" size={18} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={type.body} numberOfLines={1}>{a.title}</Text>
                  <Text style={type.tiny}>{a.animal?.name} · {fmtDateTime(a.occurredAt)}</Text>
                </View>
              </View>
            </Card>
          ))
        ) : (
          <Empty text="Add your first animal to get started." action={<Button title="Add animal" icon="add" onPress={() => nav.navigate('AnimalForm', {})} />} />
        )}
      </Section>
    </Screen>
  );
}
