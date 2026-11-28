import React, { useState } from 'react';
import { Alert, Dimensions, Image, Pressable, Text, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { launchCamera, launchImageLibrary, ImagePickerResponse } from 'react-native-image-picker';
import { animalsApi, healthApi, medsApi, photosApi, reproductionApi, weightsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { ActivityType, Animal, AnimalDetail, Photo } from '../api/types';
import { Badge, Button, Card, Chips, Empty, ErrorView, Loading, Section, Stat, styles } from '../components/UI';
import GrowthChart from '../components/GrowthChart';
import { colors, riskColor, spacing, type } from '../theme';
import { fmtAge, fmtDate, fmtDateTime, fmtKg, fmtMoney, relative, titleCase } from '../utils/format';
import { confirmDelete } from '../utils/confirm';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const ACTIVITY_ICON: Record<ActivityType, string> = {
  PURCHASE: '🛒', BIRTH: '🍼', WEIGHT: '⚖️', HEALTH: '🩺', MEDICATION: '💊', DOSE: '💉', REPRODUCTION: '🧬',
  PHOTO: '📷', FEEDING: '🌾', NOTE: '📝', STATUS_CHANGE: '🔁', AI_REPORT: '🤖',
};

function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <View style={[styles.rowBetween, { paddingVertical: 6 }]}>
      <Text style={type.small}>{label}</Text>
      <Text style={[type.body, { flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }]}>{value || '—'}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- Overview
export function OverviewTab({ detail, navigation }: { detail: AnimalDetail; navigation: Nav }) {
  const { animal: a, stats } = detail;
  const g = stats.growth;
  return (
    <View>
      <View style={[styles.row, { gap: spacing.sm }]}>
        <Stat label="Weight" value={fmtKg(a.currentWeightKg)} />
        <Stat label="Gain" value={g ? `${g.totalGainKg >= 0 ? '+' : ''}${g.totalGainKg} kg` : '—'} hint={g ? `${g.days} days` : undefined} />
        <Stat label="Daily gain" value={g ? `${Math.round(g.avgDailyGainKg * 1000)} g` : '—'} />
      </View>

      {stats.nextDose ? (
        <Card style={{ marginTop: spacing.md, borderColor: colors.warning }} onPress={() => navigation.navigate('MedicationDetail', { animalId: a.id, medicationId: stats.nextDose!.medication.id })}>
          <Text style={type.small}>Next medicine dose</Text>
          <Text style={type.h3}>{stats.nextDose.medication.name} · {stats.nextDose.medication.dosage}</Text>
          <Text style={type.small}>{fmtDateTime(stats.nextDose.scheduledAt)} ({relative(stats.nextDose.scheduledAt)})</Text>
        </Card>
      ) : null}

      <Section title="Quick add">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button small variant="secondary" title="⚖️ Weight" onPress={() => navigation.navigate('AddWeight', { animalId: a.id })} />
          <Button small variant="secondary" title="🩺 Health" onPress={() => navigation.navigate('AddHealth', { animalId: a.id })} />
          <Button small variant="secondary" title="💊 Medicine" onPress={() => navigation.navigate('AddMedication', { animalId: a.id })} />
          {a.gender !== 'MALE' ? <Button small variant="secondary" title="🧬 Breeding" onPress={() => navigation.navigate('AddReproduction', { animalId: a.id })} /> : null}
          <Button small variant="secondary" title="📝 Note" onPress={() => navigation.navigate('AddNote', { animalId: a.id })} />
        </View>
      </Section>

      <Section title="🤖 AI analysis">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button small title="Full health review" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'FULL_HEALTH' })} />
          <Button small variant="secondary" title="Growth" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'GROWTH' })} />
          <Button small variant="secondary" title="Medicines" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'MEDICATION_REVIEW' })} />
          {a.gender !== 'MALE' ? (
            <Button small variant="secondary" title="Reproduction" onPress={() => navigation.navigate('AiReport', { animalId: a.id, type: 'REPRODUCTION' })} />
          ) : null}
          <Button small variant="ghost" title="Ask the AI vet →" onPress={() => navigation.navigate('Chat', { expert: 'GENERAL_VET', animalId: a.id })} />
        </View>
      </Section>

      <Section title="Details">
        <Card>
          <Row label="Species / breed" value={`${titleCase(a.species)}${a.breed ? ` · ${a.breed}` : ''}`} />
          <Row label="Gender" value={titleCase(a.gender)} />
          <Row label="Date of birth" value={a.dateOfBirth ? `${fmtDate(a.dateOfBirth)} (${fmtAge(a.ageMonths)})` : null} />
          <Row label="Color" value={a.color} />
          <Row label="Mother (dam)" value={a.dam?.name} />
          <Row label="Father (sire)" value={a.sire?.name} />
          <Row label="Offspring" value={String(stats.offspringAsDam || 0)} />
        </Card>
      </Section>

      {a.acquisitionType === 'PURCHASED' ? (
        <Section title="🛒 Purchase">
          <Card>
            <Row label="Purchase date" value={fmtDate(a.purchaseDate)} />
            <Row label="Price" value={fmtMoney(a.purchasePrice, a.purchaseCurrency)} />
            <Row label="Bought from" value={a.purchaseSource} />
            <Row label="Weight at purchase" value={fmtKg(a.purchaseWeightKg)} />
            <Row label="Days owned" value={a.daysOwned != null ? String(a.daysOwned) : null} />
            {a.purchasePrice && a.purchaseWeightKg ? (
              <Row label="Price per kg" value={fmtMoney(+(a.purchasePrice / a.purchaseWeightKg).toFixed(2), a.purchaseCurrency)} />
            ) : null}
          </Card>
        </Section>
      ) : (
        <Section title="Origin"><Card><Row label="Acquired" value={titleCase(a.acquisitionType)} /></Card></Section>
      )}

      {stats.lastHealthRecord ? (
        <Section title="Last health record">
          <Card>
            <Text style={type.h3}>{stats.lastHealthRecord.title}</Text>
            <Text style={type.small}>{titleCase(stats.lastHealthRecord.type)} · {fmtDate(stats.lastHealthRecord.recordedAt)}</Text>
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
  return (
    <View>
      <Chips options={TIMELINE_FILTERS} value={filter} onChange={setFilter} />
      <Button small variant="secondary" title="📝 Add note / feeding" onPress={() => navigation.navigate('AddNote', { animalId })} style={{ marginBottom: spacing.md }} />
      {q.isLoading ? <Loading /> : null}
      {!q.isLoading && !items.length ? <Empty text="Nothing on the timeline yet." /> : null}
      {items.map((a) => {
        const month = new Date(a.occurredAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        const header = month !== lastMonth ? month : null;
        lastMonth = month;
        const photoUrl = a.type === 'PHOTO' ? (a.metadata as { url?: string } | null)?.url : null;
        return (
          <View key={a.id}>
            {header ? <Text style={[type.h3, { marginTop: spacing.md, marginBottom: spacing.sm }]}>{header}</Text> : null}
            <View style={{ flexDirection: 'row' }}>
              <View style={{ alignItems: 'center', width: 36 }}>
                <Text style={{ fontSize: 18 }}>{ACTIVITY_ICON[a.type]}</Text>
                <View style={{ flex: 1, width: 2, backgroundColor: colors.border, marginTop: 4 }} />
              </View>
              <Card style={{ flex: 1 }}>
                <Text style={type.small}>{fmtDateTime(a.occurredAt)}{a.user ? ` · ${a.user.name}` : ''}</Text>
                <Text style={type.h3}>{a.title}</Text>
                {a.description ? <Text style={[type.body, { marginTop: 4 }]}>{a.description}</Text> : null}
                {photoUrl ? <Image source={{ uri: photoUrl }} style={{ height: 160, borderRadius: 8, marginTop: spacing.sm }} /> : null}
              </Card>
            </View>
          </View>
        );
      })}
      {q.hasNextPage ? <Button variant="ghost" title="Load more" loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------- Weight
export function WeightTab({ animal, navigation }: { animal: Animal; navigation: Nav }) {
  const qc = useQueryClient();
  const growth = useQuery({ queryKey: ['growth', animal.id], queryFn: () => weightsApi.growth(animal.id) });
  const list = useQuery({ queryKey: ['weights', animal.id], queryFn: () => weightsApi.list(animal.id) });
  const del = useMutation({
    mutationFn: (id: number) => weightsApi.remove(animal.id, id),
    onSuccess: () => qc.invalidateQueries(),
  });
  if (growth.isLoading) return <Loading />;
  if (growth.error) return <ErrorView message={errorMessage(growth.error)} onRetry={growth.refetch} />;
  const s = growth.data?.summary;

  return (
    <View>
      <Button title="⚖️ Record weight" onPress={() => navigation.navigate('AddWeight', { animalId: animal.id })} />
      {s ? (
        <>
          <View style={[styles.row, { gap: spacing.sm, marginTop: spacing.md }]}>
            <Stat label="Start" value={fmtKg(s.startKg)} hint={fmtDate(s.startDate)} />
            <Stat label="Now" value={fmtKg(s.currentKg)} hint={fmtDate(s.currentDate)} />
            <Stat label="Total gain" value={`${s.totalGainKg >= 0 ? '+' : ''}${s.totalGainKg} kg`} />
          </View>
          <View style={[styles.row, { gap: spacing.sm, marginTop: spacing.sm }]}>
            <Stat label="Avg daily gain" value={`${Math.round(s.avgDailyGainKg * 1000)} g`} />
            <Stat label="Avg monthly" value={s.avgMonthlyGainKg != null ? `${s.avgMonthlyGainKg} kg` : '—'} />
            <Stat label="Best month" value={s.bestMonth ? new Date(`${s.bestMonth}-01`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : '—'} />
          </View>
        </>
      ) : null}

      <Section title="Month-wise growth">
        <Card>
          <GrowthChart months={growth.data?.months || []} />
        </Card>
        {growth.data?.months.length ? (
          <Card>
            {[...growth.data.months].reverse().map((m) => (
              <View key={m.month} style={[styles.rowBetween, { paddingVertical: 6 }]}>
                <Text style={type.body}>{new Date(`${m.month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Text>
                <Text style={type.body}>
                  {m.weightKg != null ? fmtKg(m.weightKg) : 'no weigh-in'}
                  {m.changeKg != null ? (
                    <Text style={{ color: m.changeKg >= 0 ? colors.primary : colors.danger }}>{`  ${m.changeKg >= 0 ? '+' : ''}${m.changeKg} kg`}</Text>
                  ) : null}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}
      </Section>

      <Section title="All weigh-ins">
        {[...(list.data || [])].reverse().map((w) => (
          <Card key={w.id}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={type.h3}>{fmtKg(w.weightKg)}</Text>
                <Text style={type.small}>{fmtDate(w.recordedAt)} · {titleCase(w.method)}{w.bodyConditionScore ? ` · BCS ${w.bodyConditionScore}` : ''}</Text>
                {w.note ? <Text style={type.small}>{w.note}</Text> : null}
              </View>
              <Button small variant="ghost" title="Delete" onPress={() => confirmDelete('this weight', () => del.mutate(w.id))} />
            </View>
          </Card>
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
  return (
    <View>
      <Button title="🩺 Add health record" onPress={() => navigation.navigate('AddHealth', { animalId })} />
      <Button small variant="ghost" title="Ask the medical expert →" onPress={() => navigation.navigate('Chat', { expert: 'MEDICAL', animalId })} style={{ marginTop: spacing.sm }} />
      {q.isLoading ? <Loading /> : null}
      {q.data && !q.data.length ? <Empty text="No health records yet." /> : null}
      {q.data?.map((h) => (
        <Card key={h.id} style={{ marginTop: spacing.md }}>
          <View style={styles.rowBetween}>
            <Badge text={titleCase(h.type)} color={h.type === 'ILLNESS' || h.type === 'INJURY' ? colors.danger : colors.info} />
            {h.severity ? <Badge text={h.severity} color={riskColor(h.severity)} /> : null}
          </View>
          <Text style={[type.h3, { marginTop: 6 }]}>{h.title}</Text>
          <Text style={type.small}>{fmtDate(h.recordedAt)}{h.vetName ? ` · ${h.vetName}` : ''}</Text>
          {h.symptoms ? <Text style={type.body}>Symptoms: {h.symptoms}</Text> : null}
          {h.diagnosis ? <Text style={type.body}>Diagnosis: {h.diagnosis}</Text> : null}
          {h.treatment ? <Text style={type.body}>Treatment: {h.treatment}</Text> : null}
          <Text style={type.small}>
            {[h.temperatureC && `🌡 ${h.temperatureC}°C`, h.heartRateBpm && `❤️ ${h.heartRateBpm} bpm`, h.respiratoryRate && `🫁 ${h.respiratoryRate}/min`, h.cost != null && `Cost ${h.cost}`]
              .filter(Boolean).join('  ')}
          </Text>
          {h.nextDueDate ? <Text style={[type.small, { color: colors.warning }]}>Next due {fmtDate(h.nextDueDate)}</Text> : null}
          <Button small variant="ghost" title="Delete" onPress={() => confirmDelete('this record', () => del.mutate(h.id))} style={{ alignSelf: 'flex-end' }} />
        </Card>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- Medicine
export function MedicineTab({ animalId, navigation }: { animalId: number; navigation: Nav }) {
  const q = useQuery({ queryKey: ['meds', animalId], queryFn: () => medsApi.list(animalId) });
  return (
    <View>
      <Button title="💊 Start medicine course" onPress={() => navigation.navigate('AddMedication', { animalId })} />
      {q.isLoading ? <Loading /> : null}
      {q.data && !q.data.length ? <Empty text="No medicines recorded." /> : null}
      {q.data?.map((m) => (
        <Card key={m.id} style={{ marginTop: spacing.md }} onPress={() => navigation.navigate('MedicationDetail', { animalId, medicationId: m.id })}>
          <View style={styles.rowBetween}>
            <Text style={type.h3}>{m.name}</Text>
            <Badge text={m.status} color={m.status === 'ACTIVE' ? colors.primary : colors.muted} />
          </View>
          <Text style={type.small}>{m.dosage} · {titleCase(m.route)} · every {m.intervalHours}h{m.purpose ? ` · ${m.purpose}` : ''}</Text>
          {m.nextDose ? <Text style={[type.body, { marginTop: 4 }]}>Next: {fmtDateTime(m.nextDose.scheduledAt)} ({relative(m.nextDose.scheduledAt)})</Text> : null}
          {m.stats ? (
            <Text style={type.small}>
              Given {m.stats.taken} · skipped {m.stats.skipped} · missed {m.stats.missed} · left {m.stats.remaining}
              {m.stats.adherencePct != null ? ` · ${m.stats.adherencePct}% on time` : ''}
            </Text>
          ) : null}
          {m.inWithdrawal ? <Text style={[type.small, { color: colors.danger }]}>⚠️ Withdrawal until {fmtDate(m.withdrawalEndsAt)} - do not sell milk/meat</Text> : null}
        </Card>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- Breeding (gynecology)
export function BreedingTab({ animal, navigation }: { animal: Animal; navigation: Nav }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['repro', animal.id], queryFn: () => reproductionApi.list(animal.id) });
  const del = useMutation({ mutationFn: (id: number) => reproductionApi.remove(animal.id, id), onSuccess: () => qc.invalidateQueries() });
  if (q.isLoading) return <Loading />;
  const s = q.data?.summary;
  const statusColor = s?.status === 'PREGNANT' ? colors.accent : s?.status === 'SERVED' ? colors.info : colors.muted;
  return (
    <View>
      {s ? (
        <Card>
          <View style={styles.rowBetween}>
            <Text style={type.h3}>Reproductive status</Text>
            <Badge text={s.status} color={statusColor} />
          </View>
          {s.expectedDueDate ? (
            <Text style={[type.body, { marginTop: 6 }]}>
              Expected due {fmtDate(s.expectedDueDate)}{s.daysToDue != null ? ` · ${s.daysToDue} days to go` : ''}
            </Text>
          ) : null}
          <Text style={type.small}>
            Births {s.totalBirths} · offspring {s.totalOffspring}{s.lastBirthDate ? ` · last ${fmtDate(s.lastBirthDate)}` : ''}
            {s.gestationDays ? ` · gestation ~${s.gestationDays} days` : ''}
          </Text>
        </Card>
      ) : null}
      <Button title="🧬 Record heat / service / check / birth" onPress={() => navigation.navigate('AddReproduction', { animalId: animal.id })} />
      <Button small variant="ghost" title="Ask the animal gynecologist →" onPress={() => navigation.navigate('Chat', { expert: 'GYNECOLOGIST', animalId: animal.id })} style={{ marginTop: spacing.sm }} />
      {q.data?.items.map((r) => (
        <Card key={r.id} style={{ marginTop: spacing.md }}>
          <View style={styles.rowBetween}>
            <Text style={type.h3}>{titleCase(r.eventType)}</Text>
            {r.pregnancyResult ? <Badge text={r.pregnancyResult} color={r.pregnancyResult === 'POSITIVE' ? colors.primary : colors.muted} /> : null}
          </View>
          <Text style={type.small}>{fmtDate(r.eventDate)}{r.sireInfo ? ` · Sire: ${r.sireInfo}` : ''}</Text>
          {r.expectedDueDate ? <Text style={type.body}>Due {fmtDate(r.expectedDueDate)}</Text> : null}
          {r.offspringCount != null ? <Text style={type.body}>Offspring: {r.offspringCount}</Text> : null}
          {r.complications ? <Text style={[type.body, { color: colors.danger }]}>Complications: {r.complications}</Text> : null}
          {r.notes ? <Text style={type.small}>{r.notes}</Text> : null}
          <Button small variant="ghost" title="Delete" onPress={() => confirmDelete('this event', () => del.mutate(r.id))} style={{ alignSelf: 'flex-end' }} />
        </Card>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- Photos
const GAP = 6;
const SIZE = (Dimensions.get('window').width - spacing.lg * 2 - GAP * 2) / 3;

export function PhotosTab({ animal, navigation }: { animal: Animal; navigation: Nav }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['photos', animal.id], queryFn: () => photosApi.list(animal.id) });
  const [uploading, setUploading] = useState(false);

  const handlePick = async (res: ImagePickerResponse) => {
    const asset = res.assets?.[0];
    if (res.didCancel || !asset?.uri) return;
    setUploading(true);
    try {
      await photosApi.upload(animal.id, {
        uri: asset.uri,
        type: asset.type || 'image/jpeg',
        name: asset.fileName || `photo-${Date.now()}.jpg`,
      });
      qc.invalidateQueries();
    } catch (e) {
      Alert.alert('Upload failed', errorMessage(e));
    } finally {
      setUploading(false);
    }
  };
  const opts = { mediaType: 'photo' as const, quality: 0.8 as const, maxWidth: 1600, maxHeight: 1600 };

  const onPhoto = (p: Photo) =>
    Alert.alert(p.caption || fmtDate(p.takenAt), p.weightKgAtTime ? `Weight at the time: ${fmtKg(p.weightKgAtTime)}` : undefined, [
      { text: 'Set as profile photo', onPress: () => photosApi.setProfile(animal.id, p.id).then(() => qc.invalidateQueries()) },
      { text: '🤖 AI photo assessment', onPress: () => navigation.navigate('AiReport', { animalId: animal.id, type: 'PHOTO', photoId: p.id }) },
      { text: 'Delete', style: 'destructive', onPress: () => confirmDelete('this photo', () => photosApi.remove(animal.id, p.id).then(() => qc.invalidateQueries())) },
      { text: 'Close', style: 'cancel' },
    ]);

  // Group by month to show how the animal changed over time.
  const groups = new Map<string, Photo[]>();
  q.data?.forEach((p) => {
    const k = new Date(p.takenAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    groups.set(k, [...(groups.get(k) || []), p]);
  });

  return (
    <View>
      <View style={[styles.row, { gap: spacing.sm }]}>
        <Button title="📷 Camera" style={{ flex: 1 }} loading={uploading} onPress={() => launchCamera(opts, handlePick)} />
        <Button title="🖼 Gallery" variant="secondary" style={{ flex: 1 }} disabled={uploading} onPress={() => launchImageLibrary(opts, handlePick)} />
      </View>
      {q.isLoading ? <Loading /> : null}
      {q.data && !q.data.length ? <Empty text="No photos yet. Take one every month to see growth over time." /> : null}
      {[...groups.entries()].map(([month, photos]) => (
        <View key={month}>
          <Text style={[type.h3, { marginTop: spacing.lg, marginBottom: spacing.sm }]}>{month}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
            {photos.map((p) => (
              <Pressable key={p.id} onPress={() => onPhoto(p)}>
                <Image source={{ uri: p.url }} style={{ width: SIZE, height: SIZE, borderRadius: 8, backgroundColor: colors.border }} />
                {p.weightKgAtTime ? (
                  <Text style={{ position: 'absolute', bottom: 4, left: 4, color: colors.white, fontSize: 11, fontWeight: '700', textShadowColor: '#000', textShadowRadius: 3 }}>
                    {Math.round(p.weightKgAtTime)} kg
                  </Text>
                ) : null}
                {animal.profilePhotoUrl === p.url ? <Text style={{ position: 'absolute', top: 4, right: 6 }}>⭐</Text> : null}
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
