import React, { useState } from 'react';
import { Alert, Dimensions, Image, Text, View } from 'react-native';
import Animated, { FadeOutLeft, LinearTransition, ZoomIn } from 'react-native-reanimated';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MediaViewer, fmtDuration, pickMedia, type PickKind } from '../components/Media';
import { mediaUri } from '../config';
import { animalsApi, healthApi, medsApi, photosApi, reproductionApi, weightsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { Animal, AnimalDetail, Photo } from '../api/types';
import {
  Badge, Button, Card, Chips, Empty, ErrorView, FadeIn, Loading, MetricCard, PressableScale, Section, SegmentMeter,
  Stat, Tile, styles,
} from '../components/UI';
import StackedBarChart from '../components/StackedBarChart';
import { ACTIVITY_ICON, Icon, MIcon } from '../components/Icon';
import { colors, riskColor, spacing, toneAt, type } from '../theme';
import { fmtAge, fmtDate, fmtDateTime, fmtKg, fmtMoney, monthLabel, relative, titleCase } from '../utils/format';
import { confirmDelete } from '../utils/confirm';
import { useAnimalAccess } from '../components/Access';
import { AnimalCostsCard } from './FarmScreens';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <View style={[styles.rowBetween, { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,0.05)' }]}>
      <Text style={type.small}>{label}</Text>
      <Text style={[type.body, { flexShrink: 1, textAlign: 'right', marginLeft: spacing.md, fontWeight: '500' }]}>{value || '—'}</Text>
    </View>
  );
}

/** Edit (pencil) and delete (bin) buttons on a record. */
function RecordActions({ onEdit, onDelete, style }: { onEdit?: () => void; onDelete?: () => void; style?: object }) {
  return (
    <View style={[styles.rowCenter, { gap: spacing.md }, style]}>
      {onEdit ? (
        <PressableScale onPress={onEdit} accessibilityLabel="Edit" style={{ padding: 4 }}>
          <Icon name="create-outline" size={19} color={colors.muted} />
        </PressableScale>
      ) : null}
      {onDelete ? (
        <PressableScale onPress={onDelete} accessibilityLabel="Delete" style={{ padding: 4 }}>
          <Icon name="trash-outline" size={18} color={colors.muted} />
        </PressableScale>
      ) : null}
    </View>
  );
}

function QuickAction({ icon, label, onPress, index }: { icon: React.ComponentProps<typeof MIcon>['name']; label: string; onPress: () => void; index: number }) {
  return (
    <FadeIn index={index}>
      <PressableScale onPress={onPress} style={{ alignItems: 'center', width: 68 }}>
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors[toneAt(index)] as string, alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
          <MIcon name={icon} size={24} />
        </View>
        <Text style={[type.tiny, { color: colors.ink, fontWeight: '600' }]}>{label}</Text>
      </PressableScale>
    </FadeIn>
  );
}

// ---------------------------------------------------------------- Overview
export function OverviewTab({ detail, navigation }: { detail: AnimalDetail; navigation: Nav }) {
  const { animal: a, stats } = detail;
  const g = stats.growth;
  const female = a.gender !== 'MALE';
  const canEdit = a.access ? a.access.permissions.includes('edit') : true;
  return (
    <View>
      {canEdit ? <View style={[styles.rowBetween, { marginBottom: spacing.lg }]}>
        <QuickAction index={0} icon="scale-bathroom" label="Weight" onPress={() => navigation.navigate('AddWeight', { animalId: a.id })} />
        <QuickAction index={1} icon="stethoscope" label="Health" onPress={() => navigation.navigate('AddHealth', { animalId: a.id })} />
        <QuickAction index={2} icon="pill" label="Medicine" onPress={() => navigation.navigate('AddMedication', { animalId: a.id })} />
        {female ? <QuickAction index={3} icon="gender-female" label="Breeding" onPress={() => navigation.navigate('AddReproduction', { animalId: a.id })} /> : null}
        <QuickAction index={4} icon="note-text-outline" label="Note" onPress={() => navigation.navigate('AddNote', { animalId: a.id })} />
      </View> : null}

      <MetricCard
        index={1}
        icon="trending-up"
        title="Weight gain"
        tone="lavender"
        value={g ? g.totalGainKg : 0}
        suffix={g ? `kg in ${g.days} days` : 'kg · add weigh-ins'}
        pill={g ? `${Math.round(g.avgDailyGainKg * 1000)} g/day` : fmtKg(a.currentWeightKg)}
        meter={g && g.startKg ? { value: g.totalGainKg, max: Math.max(g.totalGainKg, g.startKg * 0.5) } : undefined}
      />

      {stats.nextDose ? (
        <Card tone="pink" index={2} onPress={() => navigation.navigate('MedicationDetail', { animalId: a.id, medicationId: stats.nextDose!.medication.id })}>
          <View style={styles.rowBetween}>
            <View style={styles.rowCenter}>
              <View style={styles.iconCircle}><MIcon name="needle" size={18} /></View>
              <Text style={[type.h3, { marginLeft: spacing.md }]}>Next dose</Text>
            </View>
            <Badge text={relative(stats.nextDose.scheduledAt)} />
          </View>
          <Text style={[type.h2, { marginTop: spacing.lg }]}>{stats.nextDose.medication.name}</Text>
          <Text style={type.small}>{stats.nextDose.medication.dosage} · {fmtDateTime(stats.nextDose.scheduledAt)}</Text>
        </Card>
      ) : null}

      <Section title="AI analysis">
        <View style={[styles.row, { alignItems: 'stretch' }]}>
          <Tile index={0} icon="sparkles-outline" label="Health review" tone="peach" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'FULL_HEALTH' })} />
          <Tile index={1} icon="trending-up-outline" label="Growth" tone="lime" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'GROWTH' })} />
        </View>
        <View style={[styles.row, { alignItems: 'stretch', marginTop: spacing.md }]}>
          <Tile index={2} icon="medkit-outline" label="Medicines" tone="sky" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'MEDICATION_REVIEW' })} />
          {female ? (
            <Tile index={3} icon="heart-outline" label="Reproduction" tone="pink" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'REPRODUCTION' })} />
          ) : (
            <Tile index={3} icon="chatbubbles-outline" label="Ask AI vet" tone="pink" onPress={() => navigation.navigate('Chat', { expert: 'GENERAL_VET', animalId: a.id })} />
          )}
        </View>
      </Section>

      <AnimalCostsCard animalId={a.id} canEdit={canEdit} navigation={navigation} />

      <Section title="Details">
        <Card index={0}>
          <Row label="Species / breed" value={`${titleCase(a.species)}${a.breed ? ` · ${a.breed}` : ''}`} />
          <Row label="Gender" value={titleCase(a.gender)} />
          <Row label="Born" value={a.dateOfBirth ? `${fmtDate(a.dateOfBirth)} (${fmtAge(a.ageMonths)})` : null} />
          <Row label="Color" value={a.color} />
          <Row label="Mother (dam)" value={a.dam?.name} />
          <Row label="Father (sire)" value={a.sire?.name} />
          <Row label="Offspring" value={String(stats.offspringAsDam || 0)} />
        </Card>
      </Section>

      {a.acquisitionType === 'PURCHASED' ? (
        <Section title="Purchase">
          <Card tone="lime" index={0}>
            <View style={[styles.row, { marginBottom: spacing.md }]}>
              <Stat label="Paid" value={fmtMoney(a.purchasePrice, a.purchaseCurrency)} tone="white" />
              <Stat label="Weight then" value={fmtKg(a.purchaseWeightKg)} tone="white" />
            </View>
            <Row label="Date" value={fmtDate(a.purchaseDate)} />
            <Row label="Bought from" value={a.purchaseSource} />
            <Row label="Days owned" value={a.daysOwned != null ? String(a.daysOwned) : null} />
            {a.purchasePrice && a.purchaseWeightKg ? (
              <Row label="Price per kg" value={fmtMoney(+(a.purchasePrice / a.purchaseWeightKg).toFixed(2), a.purchaseCurrency)} />
            ) : null}
          </Card>
        </Section>
      ) : null}
      {a.notes ? <Section title="Notes"><Card><Text style={type.body}>{a.notes}</Text></Card></Section> : null}
    </View>
  );
}

// ---------------------------------------------------------------- Timeline
const TIMELINE_FILTERS = ['ALL', 'WEIGHT', 'HEALTH', 'MEDICATION', 'DOSE', 'REPRODUCTION', 'PHOTO', 'NOTE'] as const;

export function TimelineTab({ animalId, navigation }: { animalId: number; navigation: Nav }) {
  const [filter, setFilter] = useState<(typeof TIMELINE_FILTERS)[number]>('ALL');
  const q = useInfiniteQuery({
    queryKey: ['timeline', animalId, filter],
    queryFn: ({ pageParam }) => animalsApi.timeline(animalId, pageParam, filter === 'ALL' ? undefined : filter),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page < last.meta.pages ? last.meta.page + 1 : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) || [];
  let lastMonth = '';
  const { can } = useAnimalAccess(animalId);
  const qc = useQueryClient();
  const delNote = useMutation({
    mutationFn: (activityId: number) => animalsApi.removeNote(animalId, activityId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['timeline', animalId] }),
    onError: (e) => Alert.alert('Could not delete', errorMessage(e)),
  });
  return (
    <View>
      <Chips options={TIMELINE_FILTERS} value={filter} onChange={setFilter} />
      {can('edit') && <Button small variant="outline" icon="add" title="Note or feeding" onPress={() => navigation.navigate('AddNote', { animalId })} style={{ alignSelf: 'flex-start', marginBottom: spacing.lg }} />}
      {q.isLoading ? <Loading /> : null}
      {!q.isLoading && !items.length ? <Empty icon="time-outline" text="Nothing on the timeline yet." /> : null}
      {items.map((a, i) => {
        const month = new Date(a.occurredAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        const header = month !== lastMonth ? month : null;
        lastMonth = month;
        const photoUrl = a.type === 'PHOTO' ? (a.metadata as { url?: string } | null)?.url : null;
        return (
          <FadeIn key={a.id} index={i}>
            {header ? <Text style={[type.h2, { marginTop: spacing.md, marginBottom: spacing.md }]}>{header}</Text> : null}
            <View style={{ flexDirection: 'row' }}>
              <View style={{ alignItems: 'center', width: 44 }}>
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors[toneAt(i)] as string, alignItems: 'center', justifyContent: 'center' }}>
                  <MIcon name={ACTIVITY_ICON[a.type]} size={18} />
                </View>
                <View style={{ flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 4, borderRadius: 1 }} />
              </View>
              <Card style={{ flex: 1, marginLeft: 6, padding: 16 }}>
                <Text style={type.tiny}>{fmtDateTime(a.occurredAt)}{a.user ? ` · ${a.user.name}` : ''}</Text>
                <Text style={[type.h3, { marginTop: 2 }]}>{a.title}</Text>
                {a.description ? <Text style={[type.small, { marginTop: 4, color: colors.text }]}>{a.description}</Text> : null}
                {photoUrl ? <Image source={{ uri: mediaUri(photoUrl) }} style={{ height: 170, borderRadius: 18, marginTop: spacing.md }} /> : null}
                {can('edit') && (a.type === 'NOTE' || a.type === 'FEEDING') ? (
                  <RecordActions
                    style={{ alignSelf: 'flex-end', marginTop: spacing.sm }}
                    onEdit={() => navigation.navigate('AddNote', { animalId, activity: a })}
                    onDelete={() => confirmDelete('this entry', () => delNote.mutate(a.id))}
                  />
                ) : null}
              </Card>
            </View>
          </FadeIn>
        );
      })}
      {q.hasNextPage ? <Button variant="outline" title="Load more" loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------- Weight
export function WeightTab({ animal, navigation }: { animal: Animal; navigation: Nav }) {
  const qc = useQueryClient();
  const growth = useQuery({ queryKey: ['growth', animal.id], queryFn: () => weightsApi.growth(animal.id) });
  const list = useQuery({ queryKey: ['weights', animal.id], queryFn: () => weightsApi.list(animal.id) });
  const del = useMutation({ mutationFn: (id: number) => weightsApi.remove(animal.id, id), onSuccess: () => qc.invalidateQueries() });
  if (growth.isLoading) return <Loading />;
  if (growth.error) return <ErrorView message={errorMessage(growth.error)} onRetry={growth.refetch} />;
  const s = growth.data?.summary;
  const months = growth.data?.months || [];
  const weights = months.map((m) => m.weightKg).filter((w): w is number => w != null);
  const lo = weights.length ? Math.max(0, Math.floor((Math.min(...weights) * 0.85) / 10) * 10) : 0;
  const hi = weights.length ? Math.ceil((Math.max(...weights) * 1.05) / 10) * 10 : 10;

  const canEdit = animal.access ? animal.access.permissions.includes('edit') : true;
  return (
    <View>
      {canEdit ? <Button title="Record weight" icon="add" onPress={() => navigation.navigate('AddWeight', { animalId: animal.id })} /> : null}
      {s ? (
        <FadeIn index={1}>
          <View style={[styles.row, { marginTop: spacing.lg }]}>
            <Stat label="Start" value={fmtKg(s.startKg)} hint={fmtDate(s.startDate)} tone="lavender" />
            <Stat label="Now" value={fmtKg(s.currentKg)} hint={fmtDate(s.currentDate)} tone="sky" />
          </View>
          <View style={[styles.row, { marginTop: spacing.md }]}>
            <Stat label="Total gain" value={`${s.totalGainKg >= 0 ? '+' : ''}${s.totalGainKg} kg`} tone="lime" />
            <Stat label="Daily gain" value={`${Math.round(s.avgDailyGainKg * 1000)} g`} tone="peach" />
            <Stat label="Monthly" value={s.avgMonthlyGainKg != null ? `${s.avgMonthlyGainKg} kg` : '—'} tone="pink" />
          </View>
        </FadeIn>
      ) : null}

      <FadeIn index={2}>
        <Card style={{ marginTop: spacing.lg }}>
          <View style={[styles.rowBetween, { marginBottom: spacing.lg }]}>
            <Text style={type.h2}>Statistics</Text>
            {s?.bestMonth ? <Badge text={`Best ${monthLabel(s.bestMonth)}`} light /> : null}
          </View>
          {weights.length ? (
            <StackedBarChart
              data={months.map((m) => ({
                label: monthLabel(m.month),
                values: [m.weightKg],
                tooltip: m.changeKg != null ? `${m.changeKg >= 0 ? '+' : ''}${m.changeKg}` : m.weightKg ? `${Math.round(m.weightKg)}` : undefined,
              }))}
              seriesColors={[colors.lavenderStrong]}
              min={lo}
              max={hi}
              height={200}
              yTicks={4}
              legend={['Month-end weight (kg)']}
            />
          ) : (
            <Empty icon="barbell-outline" text="No weigh-ins yet." />
          )}
        </Card>
      </FadeIn>

      <Section title="Month by month">
        {[...months].reverse().map((m, i) => (
          <Card key={m.month} index={i} style={{ paddingVertical: 14 }}>
            <View style={styles.rowBetween}>
              <Text style={type.body}>{new Date(`${m.month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Text>
              <View style={styles.rowCenter}>
                <Text style={[type.h3, { marginRight: spacing.sm }]}>{m.weightKg != null ? fmtKg(m.weightKg) : '—'}</Text>
                {m.changeKg != null ? <Badge text={`${m.changeKg >= 0 ? '+' : ''}${m.changeKg}`} color={m.changeKg >= 0 ? colors.success : colors.danger} light /> : null}
              </View>
            </View>
          </Card>
        ))}
      </Section>

      <Section title="All weigh-ins">
        {[...(list.data || [])].reverse().map((w) => (
          <Animated.View key={w.id} layout={LinearTransition.springify()} exiting={FadeOutLeft}>
            <Card style={{ paddingVertical: 14 }}>
              <View style={styles.rowBetween}>
                <View>
                  <Text style={type.h3}>{fmtKg(w.weightKg)}</Text>
                  <Text style={type.tiny}>{fmtDate(w.recordedAt)} · {titleCase(w.method)}{w.bodyConditionScore ? ` · BCS ${w.bodyConditionScore}` : ''}</Text>
                </View>
                {canEdit ? (
                  <RecordActions
                    onEdit={() => navigation.navigate('AddWeight', { animalId: animal.id, record: w })}
                    onDelete={() => confirmDelete('this weight', () => del.mutate(w.id))}
                  />
                ) : null}
              </View>
            </Card>
          </Animated.View>
        ))}
      </Section>
    </View>
  );
}

// ---------------------------------------------------------------- Health
export function HealthTab({ animalId, navigation }: { animalId: number; navigation: Nav }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['health', animalId], queryFn: () => healthApi.list(animalId) });
  const del = useMutation({ mutationFn: (id: number) => healthApi.remove(animalId, id), onSuccess: () => qc.invalidateQueries() });
  const { can } = useAnimalAccess(animalId);
  return (
    <View>
      <View style={styles.row}>
        {can('edit') ? <Button title="Add record" icon="add" onPress={() => navigation.navigate('AddHealth', { animalId })} style={{ flex: 1 }} /> : null}
        <Button title="Ask expert" icon="sparkles-outline" variant="outline" onPress={() => navigation.navigate('Chat', { expert: 'MEDICAL', animalId })} />
      </View>
      {q.isLoading ? <Loading /> : null}
      {q.data && !q.data.length ? <Empty icon="medkit-outline" text="No health records yet." /> : null}
      <View style={{ marginTop: spacing.lg }}>
        {q.data?.map((h, i) => (
          <Card key={h.id} index={i} tone={h.type === 'ILLNESS' || h.type === 'INJURY' ? 'pink' : h.type === 'VACCINATION' ? 'lime' : 'white'}>
            <View style={styles.rowBetween}>
              <Badge text={titleCase(h.type)} />
              {h.severity ? <Badge text={titleCase(h.severity)} color={riskColor(h.severity)} light /> : null}
            </View>
            <Text style={[type.h2, { marginTop: spacing.md }]}>{h.title}</Text>
            <Text style={type.small}>{fmtDate(h.recordedAt)}{h.vetName ? ` · ${h.vetName}` : ''}</Text>
            {h.symptoms ? <Text style={[type.body, { marginTop: 6 }]}><Text style={{ fontWeight: '700' }}>Symptoms </Text>{h.symptoms}</Text> : null}
            {h.diagnosis ? <Text style={type.body}><Text style={{ fontWeight: '700' }}>Diagnosis </Text>{h.diagnosis}</Text> : null}
            {h.treatment ? <Text style={type.body}><Text style={{ fontWeight: '700' }}>Treatment </Text>{h.treatment}</Text> : null}
            <View style={[styles.rowCenter, { gap: 6, marginTop: spacing.md, flexWrap: 'wrap' }]}>
              {h.temperatureC ? <Badge text={`${h.temperatureC}°C`} color={h.temperatureC >= 40 ? colors.danger : colors.ink} light /> : null}
              {h.heartRateBpm ? <Badge text={`${h.heartRateBpm} bpm`} light /> : null}
              {h.respiratoryRate ? <Badge text={`${h.respiratoryRate}/min`} light /> : null}
              {h.cost != null ? <Badge text={`Cost ${h.cost} · in expenses`} light /> : null}
              {h.nextDueDate ? <Badge text={`Next ${fmtDate(h.nextDueDate)}`} color={colors.warning} light /> : null}
            </View>
            {can('edit') ? (
              <RecordActions
                style={{ alignSelf: 'flex-end', marginTop: spacing.sm }}
                onEdit={() => navigation.navigate('AddHealth', { animalId, record: h })}
                onDelete={() => confirmDelete('this record (and its cost in expenses)', () => del.mutate(h.id))}
              />
            ) : null}
          </Card>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- Medicine
export function MedicineTab({ animalId, navigation }: { animalId: number; navigation: Nav }) {
  const q = useQuery({ queryKey: ['meds', animalId], queryFn: () => medsApi.list(animalId) });
  const { can } = useAnimalAccess(animalId);
  return (
    <View>
      {can('edit') ? <Button title="Start medicine course" icon="add" onPress={() => navigation.navigate('AddMedication', { animalId })} /> : null}
      {q.isLoading ? <Loading /> : null}
      {q.data && !q.data.length ? <Empty icon="medkit-outline" text="No medicines recorded." /> : null}
      <View style={{ marginTop: spacing.lg }}>
        {q.data?.map((m, i) => {
          const active = m.status === 'ACTIVE';
          const done = (m.stats?.taken || 0) + (m.stats?.skipped || 0);
          return (
            <Card key={m.id} index={i} tone={active ? toneAt(i) : 'white'} onPress={() => navigation.navigate('MedicationDetail', { animalId, medicationId: m.id })}>
              <View style={styles.rowBetween}>
                <View style={styles.rowCenter}>
                  <View style={styles.iconCircle}><MIcon name="pill" size={18} /></View>
                  <Text style={[type.h3, { marginLeft: spacing.md }]}>{m.name}</Text>
                </View>
                <Badge text={active ? `${m.stats?.adherencePct ?? 100}% on time` : titleCase(m.status)} color={active ? colors.ink : colors.muted} />
              </View>
              <Text style={[type.small, { marginTop: spacing.md }]}>{m.dosage} · {titleCase(m.route)} · every {m.intervalHours}h{m.purpose ? ` · ${m.purpose}` : ''}</Text>
              {m.stats ? (
                <>
                  <View style={[styles.row, { alignItems: 'flex-end', marginVertical: spacing.md }]}>
                    <Text style={[type.number, { fontSize: 38, lineHeight: 42 }]}>{m.stats.taken}</Text>
                    <Text style={[type.small, { marginBottom: 6 }]}>/ {m.stats.total} doses given</Text>
                  </View>
                  <SegmentMeter value={done} max={Math.max(m.stats.total, 1)} segments={Math.min(Math.max(m.stats.total, 4), 10)} tone={active ? toneAt(i) : 'white'} height={30} />
                </>
              ) : null}
              {m.nextDose ? <Text style={[type.body, { marginTop: spacing.md }]}>Next {fmtDateTime(m.nextDose.scheduledAt)} · {relative(m.nextDose.scheduledAt)}</Text> : null}
              {m.inWithdrawal ? (
                <View style={[styles.rowCenter, { marginTop: spacing.sm }]}>
                  <Icon name="warning-outline" size={16} color={colors.danger} />
                  <Text style={[type.small, { color: colors.danger, marginLeft: 6 }]}>Withdrawal until {fmtDate(m.withdrawalEndsAt)} - no milk/meat sale</Text>
                </View>
              ) : null}
            </Card>
          );
        })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- Breeding (gynecology)
export function BreedingTab({ animal, navigation }: { animal: Animal; navigation: Nav }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['repro', animal.id], queryFn: () => reproductionApi.list(animal.id) });
  const del = useMutation({ mutationFn: (id: number) => reproductionApi.remove(animal.id, id), onSuccess: () => qc.invalidateQueries() });
  const canEdit = animal.access ? animal.access.permissions.includes('edit') : true;
  if (q.isLoading) return <Loading />;
  const s = q.data?.summary;
  const gestationDone = s?.gestationDays && s.daysToDue != null ? Math.max(0, s.gestationDays - s.daysToDue) : 0;
  return (
    <View>
      {s ? (
        <Card tone={s.status === 'PREGNANT' ? 'peach' : s.status === 'SERVED' ? 'sky' : 'white'} index={0}>
          <View style={styles.rowBetween}>
            <View style={styles.rowCenter}>
              <View style={styles.iconCircle}><MIcon name="heart-pulse" size={18} /></View>
              <Text style={[type.h3, { marginLeft: spacing.md }]}>Reproductive status</Text>
            </View>
            <Badge text={titleCase(s.status)} />
          </View>
          {s.expectedDueDate && s.daysToDue != null ? (
            <>
              <View style={[styles.row, { alignItems: 'flex-end', marginVertical: spacing.lg }]}>
                <Text style={type.number}>{s.daysToDue}</Text>
                <Text style={[type.small, { marginBottom: 8 }]}>days to due · {fmtDate(s.expectedDueDate)}</Text>
              </View>
              {s.gestationDays ? <SegmentMeter value={gestationDone} max={s.gestationDays} segments={9} tone="peach" /> : null}
            </>
          ) : (
            <Text style={[type.body, { marginTop: spacing.md }]}>Open - record heat or service to start tracking.</Text>
          )}
          <Text style={[type.small, { marginTop: spacing.md }]}>
            {s.totalBirths} births · {s.totalOffspring} offspring{s.lastBirthDate ? ` · last ${fmtDate(s.lastBirthDate)}` : ''}{s.gestationDays ? ` · gestation ~${s.gestationDays}d` : ''}
          </Text>
        </Card>
      ) : null}
      <View style={styles.row}>
        {canEdit ? <Button title="Record event" icon="add" onPress={() => navigation.navigate('AddReproduction', { animalId: animal.id })} style={{ flex: 1 }} /> : null}
        <Button title="Gynecologist" icon="sparkles-outline" variant="outline" onPress={() => navigation.navigate('Chat', { expert: 'GYNECOLOGIST', animalId: animal.id })} />
      </View>
      <View style={{ marginTop: spacing.lg }}>
        {q.data?.items.map((r, i) => (
          <Card key={r.id} index={i + 1}>
            <View style={styles.rowBetween}>
              <Text style={type.h3}>{titleCase(r.eventType)}</Text>
              {r.pregnancyResult ? <Badge text={titleCase(r.pregnancyResult)} color={r.pregnancyResult === 'POSITIVE' ? colors.success : colors.muted} light /> : null}
            </View>
            <Text style={type.small}>{fmtDate(r.eventDate)}{r.sireInfo ? ` · Sire: ${r.sireInfo}` : ''}</Text>
            {r.expectedDueDate ? <Text style={[type.body, { marginTop: 4 }]}>Due {fmtDate(r.expectedDueDate)}</Text> : null}
            {r.offspringCount != null ? <Text style={type.body}>Offspring: {r.offspringCount}</Text> : null}
            {r.complications ? <Text style={[type.body, { color: colors.danger }]}>Complications: {r.complications}</Text> : null}
            {r.notes ? <Text style={type.small}>{r.notes}</Text> : null}
            {canEdit ? (
              <RecordActions
                style={{ alignSelf: 'flex-end' }}
                onEdit={() => navigation.navigate('AddReproduction', { animalId: animal.id, record: r })}
                onDelete={() => confirmDelete('this event', () => del.mutate(r.id))}
              />
            ) : null}
          </Card>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- Photos
const GAP = 8;
const SIZE = (Dimensions.get('window').width - 40 - GAP * 2) / 3;

export function PhotosTab({ animal, navigation }: { animal: Animal; navigation: Nav }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['photos', animal.id], queryFn: () => photosApi.list(animal.id) });
  const [uploading, setUploading] = useState<null | 'photo' | 'video'>(null);
  const [open, setOpen] = useState<Photo | null>(null);

  const add = async (source: 'camera' | 'library', kind: PickKind) => {
    const picked = await pickMedia(source, kind);
    if (!picked) return;
    setUploading(picked.isVideo ? 'video' : 'photo');
    try {
      await photosApi.upload(animal.id, picked.file, { durationSec: picked.durationSec });
      qc.invalidateQueries();
    } catch (e) {
      Alert.alert('Upload failed', errorMessage(e));
    } finally {
      setUploading(null);
    }
  };

  const canEdit = animal.access ? animal.access.permissions.includes('edit') : true;
  const isVid = open?.mediaType === 'VIDEO';
  const close = () => setOpen(null);
  const actions = open
    ? [
        ...(canEdit && !isVid && animal.profilePhotoUrl !== open.url
          ? [{ label: 'Profile', icon: 'star-outline' as const, onPress: () => { const p = open; close(); photosApi.setProfile(animal.id, p.id).then(() => qc.invalidateQueries()).catch((e) => Alert.alert('Error', errorMessage(e))); } }]
          : []),
        ...(!isVid
          ? [{ label: 'AI check', icon: 'sparkles-outline' as const, onPress: () => { const p = open; close(); navigation.navigate('AiReport', { animalId: animal.id, type: 'PHOTO', photoId: p.id }); } }]
          : []),
        ...(canEdit
          ? [{ label: 'Delete', icon: 'trash-outline' as const, danger: true, onPress: () => { const p = open; close(); confirmDelete(isVid ? 'this video' : 'this photo', () => photosApi.remove(animal.id, p.id).then(() => qc.invalidateQueries())); } }]
          : []),
      ]
    : [];

  const groups = new Map<string, Photo[]>();
  q.data?.forEach((p) => {
    const k = new Date(p.takenAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    groups.set(k, [...(groups.get(k) || []), p]);
  });

  let n = 0;
  return (
    <View>
      {canEdit ? (
        <View style={styles.row}>
          <Button title="Photo" icon="camera-outline" style={{ flex: 1 }} loading={uploading === 'photo'} disabled={!!uploading} onPress={() => add('camera', 'photo')} />
          <Button title="Video" icon="videocam-outline" variant="outline" style={{ flex: 1 }} loading={uploading === 'video'} disabled={!!uploading} onPress={() => add('camera', 'video')} />
          <Button title="Gallery" icon="images-outline" variant="outline" style={{ flex: 1 }} disabled={!!uploading} onPress={() => add('library', 'mixed')} />
        </View>
      ) : null}
      {uploading === 'video' ? <Text style={[type.small, { marginTop: spacing.sm, textAlign: 'center' }]}>Uploading video... this can take a minute on mobile data.</Text> : null}
      {q.isLoading ? <Loading /> : null}
      {q.data && !q.data.length ? <Empty icon="camera-outline" text="No photos or videos yet. Take a photo every month to see the change over time." /> : null}
      {[...groups.entries()].map(([month, photos]) => (
        <View key={month}>
          <Text style={[type.h2, { marginTop: spacing.xl, marginBottom: spacing.md }]}>{month}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
            {photos.map((p) => (
              <Animated.View key={p.id} entering={ZoomIn.delay(Math.min(n++, 12) * 50).springify()}>
                <PressableScale onPress={() => setOpen(p)} scaleTo={0.94} accessibilityLabel={p.mediaType === 'VIDEO' ? 'Play video' : 'Open photo'}>
                  {p.mediaType === 'VIDEO' ? (
                    <View style={{ width: SIZE, height: SIZE, borderRadius: 20, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
                      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="play" size={22} color={colors.white} style={{ marginLeft: 3 }} />
                      </View>
                      {p.durationSec ? (
                        <View style={{ position: 'absolute', bottom: 6, right: 6 }}>
                          <Badge text={fmtDuration(p.durationSec)} />
                        </View>
                      ) : null}
                    </View>
                  ) : (
                    <Image source={{ uri: mediaUri(p.url) }} style={{ width: SIZE, height: SIZE, borderRadius: 20, backgroundColor: colors.border }} />
                  )}
                  {p.weightKgAtTime ? (
                    <View style={{ position: 'absolute', bottom: 6, left: 6 }}>
                      <Badge text={`${Math.round(p.weightKgAtTime)} kg`} />
                    </View>
                  ) : null}
                  {animal.profilePhotoUrl === p.url ? (
                    <View style={{ position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="star" size={13} color={colors.white} />
                    </View>
                  ) : null}
                </PressableScale>
              </Animated.View>
            ))}
          </View>
        </View>
      ))}
      <MediaViewer
        item={open ? { url: open.url, kind: open.mediaType === 'VIDEO' ? 'video' : 'image', title: open.caption || fmtDate(open.takenAt), subtitle: open.weightKgAtTime ? `Weight at the time: ${fmtKg(open.weightKgAtTime)}` : undefined } : null}
        onClose={close}
        actions={actions}
      />
    </View>
  );
}
