import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { animalsApi, healthApi, medsApi, reproductionApi, weightsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { AcquisitionType, Gender, HealthType, MedRoute, ReproEvent, Species } from '../api/types';
import {
  BackBar, Badge, Button, Card, Chips, DateField, FadeIn, Field, Loading, RichTitle, Screen, Section, SegmentMeter, Toggle, styles,
} from '../components/UI';
import { Icon, MIcon } from '../components/Icon';
import Animated, { FadeOutLeft, LinearTransition } from 'react-native-reanimated';
import { syncDoseAlerts } from '../services/localAlerts';
import { colors, spacing, type } from '../theme';

function FormHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <>
      <BackBar onBack={onBack} />
      <FadeIn style={{ marginBottom: spacing.xl }}>
        <RichTitle text={title} size={34} />
      </FadeIn>
    </>
  );
}
import { confirmDelete } from '../utils/confirm';
import { useAnimalAccess } from '../components/Access';
import { teamApi } from '../api/endpoints';
import { StockPicker } from './FarmScreens';
import { useAuth } from '../auth/AuthContext';
import { fmtDateTime, relative, titleCase } from '../utils/format';
import type { ScreenProps } from '../navigation/types';

const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
const str = (s: string) => (s.trim() === '' ? null : s.trim());

function useSave(fn: () => Promise<unknown>, onDone: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries();
      onDone();
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
}

// ------------------------------------------------------------------ Animal
const SPECIES: Species[] = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER'];
const GENDERS: Gender[] = ['FEMALE', 'MALE', 'UNKNOWN'];
const ACQ: AcquisitionType[] = ['PURCHASED', 'BORN_ON_FARM', 'GIFTED', 'OTHER'];
const STATUS = ['ACTIVE', 'SOLD', 'DECEASED', 'TRANSFERRED'] as const;

export function AnimalFormScreen({ route, navigation }: ScreenProps<'AnimalForm'>) {
  const editId = route.params?.animalId;
  const existing = useQuery({ queryKey: ['animal', editId], queryFn: () => animalsApi.get(editId!), enabled: !!editId });
  const [f, setF] = useState({
    name: '', tagNumber: '', breed: '', color: '', notes: '', purchasePrice: '', purchaseCurrency: 'USD',
    purchaseSource: '', purchaseWeightKg: '', soldPrice: '',
  });
  const [species, setSpecies] = useState<Species>('COW');
  const [gender, setGender] = useState<Gender>('FEMALE');
  const [acq, setAcq] = useState<AcquisitionType>('PURCHASED');
  const { user } = useAuth();
  const { can } = useAnimalAccess(editId);
  // Herds I may add animals to: my own + farms where I'm a manager.
  const team = useQuery({ queryKey: ['team'], queryFn: teamApi.overview, enabled: !editId });
  const herds = [
    { id: user?.id ?? 0, label: 'My herd' },
    ...(team.data?.farms.filter((fm) => fm.permissions.includes('manage')).map((fm) => ({ id: fm.owner.id, label: fm.owner.farmName || `${fm.owner.name}'s farm` })) || []),
  ];
  const [herdId, setHerdId] = useState<number | null>(null);
  const [status, setStatus] = useState<(typeof STATUS)[number]>('ACTIVE');
  const [dob, setDob] = useState<Date | null>(null);
  const [purchaseDate, setPurchaseDate] = useState<Date | null>(new Date());
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    const a = existing.data?.animal;
    if (!a) return;
    setF({
      name: a.name, tagNumber: a.tagNumber || '', breed: a.breed || '', color: a.color || '', notes: a.notes || '',
      purchasePrice: a.purchasePrice?.toString() || '', purchaseCurrency: a.purchaseCurrency || 'USD',
      purchaseSource: a.purchaseSource || '', purchaseWeightKg: a.purchaseWeightKg?.toString() || '', soldPrice: a.soldPrice?.toString() || '',
    });
    setSpecies(a.species); setGender(a.gender); setAcq(a.acquisitionType); setStatus(a.status);
    setDob(a.dateOfBirth ? new Date(a.dateOfBirth) : null);
    setPurchaseDate(a.purchaseDate ? new Date(a.purchaseDate) : null);
  }, [existing.data]);

  useEffect(() => navigation.setOptions({ title: editId ? 'Edit animal' : 'New animal' }), [navigation, editId]);

  const save = useSave(async () => {
    const body: Record<string, unknown> = {
      name: f.name.trim(), tagNumber: str(f.tagNumber), species, gender, breed: str(f.breed), color: str(f.color),
      notes: str(f.notes), dateOfBirth: dob?.toISOString() ?? null, acquisitionType: acq,
    };
    if (acq === 'PURCHASED') {
      Object.assign(body, {
        purchaseDate: purchaseDate?.toISOString() ?? null, purchasePrice: num(f.purchasePrice),
        purchaseCurrency: str(f.purchaseCurrency), purchaseSource: str(f.purchaseSource),
      });
      if (!editId) body.purchaseWeightKg = num(f.purchaseWeightKg);
    }
    if (editId) {
      body.status = status;
      if (status === 'SOLD') Object.assign(body, { soldPrice: num(f.soldPrice), soldDate: new Date().toISOString() });
      return animalsApi.update(editId, body);
    }
    if (herdId && herdId !== user?.id) body.ownerId = herdId;
    const created = await animalsApi.create(body);
    navigation.replace('AnimalDetail', { animalId: created.id });
  }, () => editId && navigation.goBack());

  const del = useMutation({
    mutationFn: () => animalsApi.remove(editId!),
    onSuccess: () => navigation.popToTop(),
  });

  if (editId && existing.isLoading) return <Loading />;
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={editId ? 'Edit **animal**' : 'Add a new\n**animal**'} />
      {!editId && herds.length > 1 ? (
        <Chips
          label="Add to"
          options={herds.map((h) => String(h.id))}
          labels={Object.fromEntries(herds.map((h) => [String(h.id), h.label]))}
          value={String(herdId ?? user?.id)}
          onChange={(v) => setHerdId(Number(v))}
        />
      ) : null}
      <Field label="Name *" value={f.name} onChangeText={set('name')} />
      <Field label="Tag / ear-tag number" value={f.tagNumber} onChangeText={set('tagNumber')} />
      <Chips label="Species" options={SPECIES} value={species} onChange={setSpecies} />
      <Field label="Breed" value={f.breed} onChangeText={set('breed')} />
      <Chips label="Gender" options={GENDERS} value={gender} onChange={setGender} />
      <DateField label="Date of birth" value={dob} onChange={setDob} optional />
      <Field label="Color / markings" value={f.color} onChangeText={set('color')} />
      <Chips label="How was it acquired?" options={ACQ} value={acq} onChange={setAcq} />
      {acq === 'PURCHASED' ? (
        <Card>
          <View style={[styles.rowCenter, { marginBottom: spacing.lg }]}>
            <View style={styles.iconCircle}><MIcon name="cart-outline" size={18} /></View>
            <Text style={[type.h3, { marginLeft: spacing.md }]}>Purchase details</Text>
          </View>
          <DateField label="Purchase date" value={purchaseDate} onChange={setPurchaseDate} optional />
          <View style={[styles.row, { gap: spacing.sm }]}>
            <View style={{ flex: 2 }}><Field label="Price" value={f.purchasePrice} onChangeText={set('purchasePrice')} keyboardType="decimal-pad" /></View>
            <View style={{ flex: 1 }}><Field label="Currency" value={f.purchaseCurrency} onChangeText={set('purchaseCurrency')} autoCapitalize="characters" maxLength={8} /></View>
          </View>
          <Field label="Bought from (seller / market)" value={f.purchaseSource} onChangeText={set('purchaseSource')} />
          {!editId ? <Field label="Weight at purchase (kg)" value={f.purchaseWeightKg} onChangeText={set('purchaseWeightKg')} keyboardType="decimal-pad" /> : null}
        </Card>
      ) : null}
      {editId ? (
        <>
          <Chips label="Status" options={STATUS} value={status} onChange={setStatus} />
          {status === 'SOLD' ? <Field label="Sold price" value={f.soldPrice} onChangeText={set('soldPrice')} keyboardType="decimal-pad" /> : null}
        </>
      ) : null}
      <Field label="Notes" value={f.notes} onChangeText={set('notes')} multiline />
      <Button title={editId ? 'Save changes' : 'Add animal'} onPress={() => (f.name.trim() ? save.mutate() : Alert.alert('Name is required'))} loading={save.isPending} />
      {editId && can('manage') ? (
        <Button title="Delete animal" variant="ghost" style={{ marginTop: spacing.md }} onPress={() => confirmDelete('this animal and all its records', () => del.mutate())} />
      ) : null}
    </Screen>
  );
}

// ------------------------------------------------------------------ Weight
export function AddWeightScreen({ route, navigation }: ScreenProps<'AddWeight'>) {
  const { animalId } = route.params;
  const [kg, setKg] = useState('');
  const [bcs, setBcs] = useState('');
  const [note, setNote] = useState('');
  const [method, setMethod] = useState<'SCALE' | 'TAPE' | 'ESTIMATE'>('SCALE');
  const [at, setAt] = useState<Date | null>(new Date());
  const save = useSave(
    () => weightsApi.add(animalId, { weightKg: num(kg), method, bodyConditionScore: num(bcs), note: str(note), recordedAt: (at || new Date()).toISOString() }),
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={'Record\n**weight**'} />
      <Field label="Weight (kg) *" value={kg} onChangeText={setKg} keyboardType="decimal-pad" autoFocus />
      <Chips label="Method" options={['SCALE', 'TAPE', 'ESTIMATE'] as const} value={method} onChange={setMethod} />
      <DateField label="Date" value={at} onChange={setAt} mode="datetime" />
      <Field label="Body condition score (1-9, optional)" value={bcs} onChangeText={setBcs} keyboardType="decimal-pad" />
      <Field label="Note" value={note} onChangeText={setNote} />
      <Button title="Save weight" onPress={() => (num(kg) ? save.mutate() : Alert.alert('Enter a weight'))} loading={save.isPending} />
    </Screen>
  );
}

// ------------------------------------------------------------------ Health
const HEALTH_TYPES: HealthType[] = ['CHECKUP', 'ILLNESS', 'INJURY', 'VACCINATION', 'DEWORMING', 'SURGERY', 'LAB_TEST', 'OTHER'];
export function AddHealthScreen({ route, navigation }: ScreenProps<'AddHealth'>) {
  const { animalId } = route.params;
  const [t, setT] = useState<HealthType>('CHECKUP');
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null>(null);
  const [f, setF] = useState({ title: '', symptoms: '', diagnosis: '', treatment: '', temperatureC: '', heartRateBpm: '', respiratoryRate: '', vetName: '', cost: '' });
  const [at, setAt] = useState<Date | null>(new Date());
  const [nextDue, setNextDue] = useState<Date | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useSave(
    () =>
      healthApi.add(animalId, {
        type: t, title: f.title.trim() || titleCase(t), severity, symptoms: str(f.symptoms), diagnosis: str(f.diagnosis),
        treatment: str(f.treatment), temperatureC: num(f.temperatureC), heartRateBpm: num(f.heartRateBpm),
        respiratoryRate: num(f.respiratoryRate), vetName: str(f.vetName), cost: num(f.cost),
        recordedAt: (at || new Date()).toISOString(), nextDueDate: nextDue?.toISOString() ?? null,
      }),
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={'New **health**\nrecord'} />
      <Chips label="Type" options={HEALTH_TYPES} value={t} onChange={setT} />
      <Field label="Title" placeholder={titleCase(t)} value={f.title} onChangeText={set('title')} />
      <DateField label="Date" value={at} onChange={setAt} mode="datetime" />
      {['ILLNESS', 'INJURY', 'CHECKUP', 'SURGERY'].includes(t) ? (
        <>
          <Chips label="Severity" options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const} value={severity} onChange={setSeverity} />
          <Field label="Symptoms" value={f.symptoms} onChangeText={set('symptoms')} multiline />
          <Field label="Diagnosis" value={f.diagnosis} onChangeText={set('diagnosis')} multiline />
        </>
      ) : null}
      <Field label="Treatment / product used" value={f.treatment} onChangeText={set('treatment')} multiline />
      <Section title="Vitals (optional)">
        <View style={[styles.row, { gap: spacing.sm }]}>
          <View style={{ flex: 1 }}><Field label="Temp °C" value={f.temperatureC} onChangeText={set('temperatureC')} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label="Heart bpm" value={f.heartRateBpm} onChangeText={set('heartRateBpm')} keyboardType="number-pad" /></View>
          <View style={{ flex: 1 }}><Field label="Breaths/min" value={f.respiratoryRate} onChangeText={set('respiratoryRate')} keyboardType="number-pad" /></View>
        </View>
      </Section>
      <Field label="Vet name" value={f.vetName} onChangeText={set('vetName')} />
      <Field label="Cost" value={f.cost} onChangeText={set('cost')} keyboardType="decimal-pad" />
      <DateField label="Next due / follow-up (creates a reminder)" value={nextDue} onChange={setNextDue} optional />
      <Button title="Save record" onPress={() => save.mutate()} loading={save.isPending} />
    </Screen>
  );
}

// ------------------------------------------------------------------ Medication
const ROUTES: MedRoute[] = ['ORAL', 'INJECTION_IM', 'INJECTION_SC', 'INJECTION_IV', 'TOPICAL', 'POUR_ON', 'INTRAMAMMARY', 'OTHER'];
const ROUTE_LABELS: Partial<Record<MedRoute, string>> = { INJECTION_IM: 'injection IM', INJECTION_SC: 'injection SC', INJECTION_IV: 'injection IV' };
const INTERVALS = ['6', '8', '12', '24', '48', '168'] as const;
const INTERVAL_LABELS = { '6': 'every 6h', '8': 'every 8h', '12': 'twice a day', '24': 'daily', '48': 'every 2 days', '168': 'weekly' };

export function AddMedicationScreen({ route, navigation }: ScreenProps<'AddMedication'>) {
  const { animalId } = route.params;
  const [f, setF] = useState({ name: '', dosage: '', purpose: '', totalDoses: '5', withdrawalDays: '', prescribedBy: '', instructions: '', customInterval: '' });
  const [routeType, setRouteType] = useState<MedRoute>('ORAL');
  const [interval, setInterval] = useState<(typeof INTERVALS)[number] | null>('24');
  const [start, setStart] = useState<Date | null>(new Date());
  const [alerts, setAlerts] = useState(true);
  const [stockItem, setStockItem] = useState<number | null>(null);
  const [doseAmount, setDoseAmount] = useState('');
  const animalQ = useQuery({ queryKey: ['animal', animalId], queryFn: () => animalsApi.get(animalId) });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useSave(
    async () => {
      await medsApi.add(animalId, {
        ...(stockItem && { inventoryItemId: stockItem, doseAmount: num(doseAmount) }),
        name: f.name.trim(), dosage: f.dosage.trim(), route: routeType, purpose: str(f.purpose),
        intervalHours: interval ? Number(interval) : num(f.customInterval), startAt: (start || new Date()).toISOString(),
        totalDoses: num(f.totalDoses), withdrawalDays: num(f.withdrawalDays), prescribedBy: str(f.prescribedBy),
        instructions: str(f.instructions), alertsEnabled: alerts,
      });
      await syncDoseAlerts().catch(() => {});
    },
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={'Start a\n**medicine** course'} />
      <Field label="Medicine name *" value={f.name} onChangeText={set('name')} placeholder="e.g. Oxytetracycline LA" />
      <Field label="Dose *" value={f.dosage} onChangeText={set('dosage')} placeholder="e.g. 10 ml or 20 mg/kg" />
      <Chips label="Route" options={ROUTES} value={routeType} onChange={setRouteType} labels={ROUTE_LABELS} />
      <Chips label="How often" options={INTERVALS} value={interval} onChange={setInterval} labels={INTERVAL_LABELS} />
      {!interval ? <Field label="Custom interval (hours)" value={f.customInterval} onChangeText={set('customInterval')} keyboardType="number-pad" /> : null}
      <Button small variant="ghost" title={interval ? 'Custom interval' : 'Use presets'} onPress={() => setInterval(interval ? null : '24')} style={{ alignSelf: 'flex-start', marginBottom: spacing.md }} />
      <DateField label="First dose" value={start} onChange={setStart} mode="datetime" />
      <Field label="Number of doses (leave empty for ongoing)" value={f.totalDoses} onChangeText={set('totalDoses')} keyboardType="number-pad" />
      <Field label="Purpose" value={f.purpose} onChangeText={set('purpose')} />
      <Field label="Meat/milk withdrawal (days)" value={f.withdrawalDays} onChangeText={set('withdrawalDays')} keyboardType="number-pad" />
      <Field label="Prescribed by" value={f.prescribedBy} onChangeText={set('prescribedBy')} />
      <Field label="Instructions" value={f.instructions} onChangeText={set('instructions')} multiline />
      <StockPicker ownerId={animalQ.data?.animal.ownerId} itemId={stockItem} onItem={setStockItem} amount={doseAmount} onAmount={setDoseAmount} doses={num(f.totalDoses) ?? undefined} />
      <Toggle icon="notifications-outline" label="Dose alerts" value={alerts} onChange={setAlerts} />
      <Button
        title="Start course"
        loading={save.isPending}
        onPress={() => (f.name.trim() && f.dosage.trim() ? save.mutate() : Alert.alert('Name and dose are required'))}
      />
    </Screen>
  );
}

export function MedicationDetailScreen({ route, navigation }: ScreenProps<'MedicationDetail'>) {
  const { animalId, medicationId } = route.params;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['med', animalId, medicationId], queryFn: () => medsApi.get(animalId, medicationId) });
  const canEdit = useAnimalAccess(animalId).can('edit');
  const refresh = () => {
    qc.invalidateQueries();
    syncDoseAlerts().catch(() => {});
  };
  const mark = useMutation({
    mutationFn: ({ doseId, status }: { doseId: number; status: 'TAKEN' | 'SKIPPED' | 'PENDING' }) => medsApi.markDose(animalId, medicationId, doseId, status),
    onSuccess: refresh,
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });
  const update = useMutation({ mutationFn: (body: Record<string, unknown>) => medsApi.update(animalId, medicationId, body), onSuccess: refresh });
  const del = useMutation({ mutationFn: () => medsApi.remove(animalId, medicationId), onSuccess: () => { refresh(); navigation.goBack(); } });

  useEffect(() => navigation.setOptions({ title: q.data?.medication.name || 'Medicine' }), [navigation, q.data]);
  if (q.isLoading || !q.data) return <Loading />;
  const { medication: m, doses, stats } = q.data;
  const statusColor = { PENDING: colors.muted, TAKEN: colors.success, SKIPPED: colors.warning, MISSED: colors.danger };
  const statusIcon = { PENDING: 'time-outline', TAKEN: 'checkmark', SKIPPED: 'play-skip-forward', MISSED: 'close' } as const;
  const done = stats.taken + stats.skipped;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar onBack={() => navigation.goBack()} title="Medicine" />
      <Card tone="lavender" index={0}>
        <View style={styles.rowBetween}>
          <View style={styles.rowCenter}>
            <View style={styles.iconCircle}><MIcon name="pill" size={18} /></View>
            <Text style={[type.h3, { marginLeft: spacing.md }]}>{m.name}</Text>
          </View>
          <Badge text={m.status === 'ACTIVE' ? `${stats.adherencePct ?? 100}% on time` : titleCase(m.status)} />
        </View>
        <View style={[styles.row, { alignItems: 'flex-end', marginVertical: spacing.lg }]}>
          <Text style={type.number}>{stats.taken}</Text>
          <Text style={[type.small, { marginBottom: 8 }]}>/ {stats.total} doses given</Text>
        </View>
        <SegmentMeter value={done} max={Math.max(stats.total, 1)} segments={Math.min(Math.max(stats.total, 4), 10)} tone="lavender" />
        <Text style={[type.body, { marginTop: spacing.lg }]}>{m.dosage} · {titleCase(m.route)} · every {m.intervalHours}h</Text>
        {m.purpose ? <Text style={type.small}>For {m.purpose}</Text> : null}
        {m.prescribedBy ? <Text style={type.small}>Prescribed by {m.prescribedBy}</Text> : null}
        {m.withdrawalDays != null ? <Text style={type.small}>Withdrawal {m.withdrawalDays} days after the last dose</Text> : null}
        {m.instructions ? <Text style={[type.body, { marginTop: 6 }]}>{m.instructions}</Text> : null}
      </Card>
      {q.data.stock ? (
        <Card tone={q.data.stock.enough ? 'sky' : 'pink'}>
          <View style={styles.rowCenter}>
            <Icon name="cube-outline" size={16} />
            <Text style={[type.h3, { marginLeft: 6, flex: 1 }]}>{q.data.stock.name}</Text>
            <Text style={[type.h3, { color: q.data.stock.quantity < 0 ? colors.danger : colors.ink }]}>{+q.data.stock.quantity.toFixed(2)} {q.data.stock.unit}</Text>
          </View>
          <Text style={[type.small, { color: colors.text, marginTop: 4 }]}>
            {q.data.stock.doseAmount} {q.data.stock.unit} per dose comes out of stock when you tap Given.
            {q.data.stock.neededForCourse ? ` Remaining doses need ${+q.data.stock.neededForCourse.toFixed(2)} ${q.data.stock.unit}${q.data.stock.enough ? '.' : ': not enough, buy more.'}` : ''}
          </Text>
        </Card>
      ) : null}
      {canEdit ? <Toggle icon="notifications-outline" label="Dose alerts" value={m.alertsEnabled} onChange={(v) => update.mutate({ alertsEnabled: v })} /> : null}
      {m.status === 'ACTIVE' && canEdit ? (
        <View style={styles.row}>
          <Button small variant="outline" title="Complete course" icon="checkmark-done" style={{ flex: 1 }} onPress={() => update.mutate({ status: 'COMPLETED' })} />
          <Button small variant="danger" title="Stop" icon="stop" style={{ flex: 1 }} onPress={() => update.mutate({ status: 'STOPPED' })} />
        </View>
      ) : null}

      <Section title="Dose schedule">
        {doses.map((d, i) => (
          <Animated.View key={d.id} layout={LinearTransition.springify()} exiting={FadeOutLeft}>
            <Card index={i} style={{ paddingVertical: 14 }}>
              <View style={styles.row}>
                <View style={[styles.iconCircle, { backgroundColor: `${statusColor[d.status]}22` }]}>
                  <Icon name={statusIcon[d.status]} size={18} color={statusColor[d.status]} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={type.body}>{fmtDateTime(d.scheduledAt)}</Text>
                  <Text style={[type.tiny, { color: statusColor[d.status] }]}>
                    {titleCase(d.status)}{d.givenAt ? ` · ${fmtDateTime(d.givenAt)}` : d.status === 'PENDING' ? ` · ${relative(d.scheduledAt)}` : ''}
                  </Text>
                </View>
                {!canEdit ? null : d.status === 'PENDING' || d.status === 'MISSED' ? (
                  <View style={[styles.rowCenter, { gap: 6 }]}>
                    <Button small title="Given" onPress={() => mark.mutate({ doseId: d.id, status: 'TAKEN' })} />
                    <Button small variant="secondary" title="Skip" onPress={() => mark.mutate({ doseId: d.id, status: 'SKIPPED' })} />
                  </View>
                ) : (
                  <Button small variant="ghost" title="Undo" onPress={() => mark.mutate({ doseId: d.id, status: 'PENDING' })} />
                )}
              </View>
            </Card>
          </Animated.View>
        ))}
      </Section>
      {canEdit && <Button title="Delete medicine" icon="trash-outline" variant="ghost" onPress={() => confirmDelete('this medicine and its doses', () => del.mutate())} />}
    </Screen>
  );
}

// ------------------------------------------------------------------ Reproduction
const EVENTS: ReproEvent[] = ['HEAT', 'INSEMINATION', 'NATURAL_MATING', 'PREGNANCY_CHECK', 'BIRTH', 'ABORTION', 'DRY_OFF', 'OTHER'];
export function AddReproductionScreen({ route, navigation }: ScreenProps<'AddReproduction'>) {
  const { animalId } = route.params;
  const [ev, setEv] = useState<ReproEvent>('HEAT');
  const [date, setDate] = useState<Date | null>(new Date());
  const [due, setDue] = useState<Date | null>(null);
  const [result, setResult] = useState<'POSITIVE' | 'NEGATIVE' | 'UNCERTAIN' | null>(null);
  const [f, setF] = useState({ sireInfo: '', offspringCount: '', complications: '', notes: '' });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useSave(
    () =>
      reproductionApi.add(animalId, {
        eventType: ev, eventDate: (date || new Date()).toISOString(), sireInfo: str(f.sireInfo),
        pregnancyResult: ev === 'PREGNANCY_CHECK' ? result : null, expectedDueDate: due?.toISOString() ?? null,
        offspringCount: ev === 'BIRTH' ? num(f.offspringCount) : null, complications: str(f.complications), notes: str(f.notes),
      }),
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={'Record a\n**breeding** event'} />
      <Chips label="Event" options={EVENTS} value={ev} onChange={setEv} />
      <DateField label="Date" value={date} onChange={setDate} mode="datetime" />
      {['INSEMINATION', 'NATURAL_MATING'].includes(ev) ? (
        <>
          <Field label="Sire / semen straw" value={f.sireInfo} onChangeText={set('sireInfo')} />
          <Text style={[type.small, { marginBottom: spacing.md }]}>Due date is calculated from the species' gestation length. Heat re-check and pregnancy-check reminders are created automatically.</Text>
        </>
      ) : null}
      {ev === 'PREGNANCY_CHECK' ? (
        <>
          <Chips label="Result" options={['POSITIVE', 'NEGATIVE', 'UNCERTAIN'] as const} value={result} onChange={setResult} />
          {result === 'POSITIVE' ? <DateField label="Expected due date (optional)" value={due} onChange={setDue} optional /> : null}
        </>
      ) : null}
      {ev === 'BIRTH' ? <Field label="Number of offspring" value={f.offspringCount} onChangeText={set('offspringCount')} keyboardType="number-pad" /> : null}
      {['BIRTH', 'ABORTION'].includes(ev) ? <Field label="Complications" value={f.complications} onChangeText={set('complications')} multiline /> : null}
      <Field label="Notes" value={f.notes} onChangeText={set('notes')} multiline />
      <Button title="Save event" onPress={() => save.mutate()} loading={save.isPending} />
    </Screen>
  );
}

// ------------------------------------------------------------------ Note / feeding
export function AddNoteScreen({ route, navigation }: ScreenProps<'AddNote'>) {
  const { animalId } = route.params;
  const [kind, setKind] = useState<'NOTE' | 'FEEDING'>('NOTE');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [at, setAt] = useState<Date | null>(new Date());
  const save = useSave(
    () => animalsApi.addNote(animalId, { type: kind, title: title.trim(), description: str(desc), occurredAt: (at || new Date()).toISOString() }),
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={'Add to the\n**timeline**'} />
      <Chips options={['NOTE', 'FEEDING'] as const} value={kind} onChange={setKind} />
      <Field label="Title *" value={title} onChangeText={setTitle} placeholder={kind === 'FEEDING' ? 'e.g. Switched to silage + 2 kg concentrate' : 'e.g. Moved to north paddock'} />
      <Field label="Details" value={desc} onChangeText={setDesc} multiline />
      <DateField label="When" value={at} onChange={setAt} mode="datetime" />
      <Button title="Add to timeline" onPress={() => (title.trim() ? save.mutate() : Alert.alert('Title is required'))} loading={save.isPending} />
    </Screen>
  );
}
