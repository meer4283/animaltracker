import React, { useEffect, useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { animalsApi, healthApi, medsApi, photosApi, reproductionApi, weightsApi, type UploadFile } from '../api/endpoints';
import { askForMedia } from '../components/Media';
import { mediaUri } from '../config';
import { errorMessage } from '../api/client';
import type { AcquisitionType, Gender, HealthType, MedRoute, ReproEvent, Species } from '../api/types';
import {
  BackBar, Badge, Button, Card, Chips, DateField, FadeIn, Field, IconButton, Loading, PressableScale, RichTitle, Screen, Section, SegmentMeter, Toggle, styles,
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
  // Profile picture chosen in the form, uploaded after saving.
  const [photo, setPhoto] = useState<UploadFile | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const pickPhoto = async () => {
    const picked = await askForMedia('Profile photo', 'photo');
    if (picked) setPhoto(picked.file);
  };
  const currentPhoto = photo?.uri || mediaUri(existing.data?.animal.profilePhotoUrl);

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
      const updated = await animalsApi.update(editId, body);
      if (photo) await photosApi.upload(editId, photo, { setAsProfile: true });
      return updated;
    }
    if (herdId && herdId !== user?.id) body.ownerId = herdId;
    const created = await animalsApi.create(body);
    if (photo) {
      await photosApi.upload(created.id, photo, { setAsProfile: true }).catch((e) => Alert.alert('Animal saved', `The photo did not upload: ${errorMessage(e)}`));
    }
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
      <PressableScale onPress={pickPhoto} accessibilityLabel={currentPhoto ? 'Change photo' : 'Add a photo'} style={{ alignSelf: 'center', marginBottom: spacing.lg }}>
        {currentPhoto ? (
          <Image source={{ uri: currentPhoto }} style={{ width: 112, height: 112, borderRadius: 56, backgroundColor: colors.border }} />
        ) : (
          <View style={{ width: 112, height: 112, borderRadius: 56, backgroundColor: colors.card, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="camera-outline" size={28} color={colors.muted} />
            <Text style={[type.tiny, { marginTop: 4 }]}>Add photo</Text>
          </View>
        )}
        <View style={{ position: 'absolute', right: 2, bottom: 2, width: 32, height: 32, borderRadius: 16, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={currentPhoto ? 'create-outline' : 'add'} size={17} color={colors.white} />
        </View>
      </PressableScale>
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
  const { animalId, record } = route.params;
  const [kg, setKg] = useState(record ? String(record.weightKg) : '');
  const [bcs, setBcs] = useState(record?.bodyConditionScore != null ? String(record.bodyConditionScore) : '');
  const [note, setNote] = useState(record?.note || '');
  const [method, setMethod] = useState<'SCALE' | 'TAPE' | 'ESTIMATE'>(record?.method || 'SCALE');
  const [at, setAt] = useState<Date | null>(record ? new Date(record.recordedAt) : new Date());
  const save = useSave(
    () => {
      const body = { weightKg: num(kg), method, bodyConditionScore: num(bcs), note: str(note), recordedAt: (at || new Date()).toISOString() };
      return record ? weightsApi.update(animalId, record.id, body) : weightsApi.add(animalId, body);
    },
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={record ? 'Edit\n**weight**' : 'Record\n**weight**'} />
      <Field label="Weight (kg) *" value={kg} onChangeText={setKg} keyboardType="decimal-pad" autoFocus={!record} />
      <Chips label="Method" options={['SCALE', 'TAPE', 'ESTIMATE'] as const} value={method} onChange={setMethod} />
      <DateField label="Date" value={at} onChange={setAt} mode="datetime" />
      <Field label="Body condition score (1-9, optional)" value={bcs} onChangeText={setBcs} keyboardType="decimal-pad" />
      <Field label="Note" value={note} onChangeText={setNote} />
      <Button title={record ? 'Save changes' : 'Save weight'} onPress={() => (num(kg) ? save.mutate() : Alert.alert('Enter a weight'))} loading={save.isPending} />
    </Screen>
  );
}

// ------------------------------------------------------------------ Health
const HEALTH_TYPES: HealthType[] = ['CHECKUP', 'ILLNESS', 'INJURY', 'VACCINATION', 'DEWORMING', 'SURGERY', 'LAB_TEST', 'OTHER'];
export function AddHealthScreen({ route, navigation }: ScreenProps<'AddHealth'>) {
  const { animalId, record } = route.params;
  const { user } = useAuth();
  const [t, setT] = useState<HealthType>(record?.type || 'CHECKUP');
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null>(record?.severity ?? null);
  const v = (x: string | number | null | undefined) => (x == null ? '' : String(x));
  const [f, setF] = useState({
    title: record?.title || '', symptoms: v(record?.symptoms), diagnosis: v(record?.diagnosis), treatment: v(record?.treatment),
    temperatureC: v(record?.temperatureC), heartRateBpm: v(record?.heartRateBpm), respiratoryRate: v(record?.respiratoryRate),
    vetName: v(record?.vetName), cost: v(record?.cost),
  });
  const [at, setAt] = useState<Date | null>(record ? new Date(record.recordedAt) : new Date());
  const [nextDue, setNextDue] = useState<Date | null>(record?.nextDueDate ? new Date(record.nextDueDate) : null);
  const set = (k: keyof typeof f) => (val: string) => setF((x) => ({ ...x, [k]: val }));
  const save = useSave(
    () => {
      const body = {
        type: t, title: f.title.trim() || titleCase(t), severity, symptoms: str(f.symptoms), diagnosis: str(f.diagnosis),
        treatment: str(f.treatment), temperatureC: num(f.temperatureC), heartRateBpm: num(f.heartRateBpm),
        respiratoryRate: num(f.respiratoryRate), vetName: str(f.vetName), cost: num(f.cost),
        recordedAt: (at || new Date()).toISOString(), nextDueDate: nextDue?.toISOString() ?? null,
      };
      return record ? healthApi.update(animalId, record.id, body) : healthApi.add(animalId, body);
    },
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={record ? 'Edit **health**\nrecord' : 'New **health**\nrecord'} />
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
      <Field label={`Cost (${user?.currency || 'USD'})`} value={f.cost} onChangeText={set('cost')} keyboardType="decimal-pad" placeholder="optional" />
      <Text style={[type.tiny, { marginTop: -spacing.sm, marginBottom: spacing.md }]}>
        A cost is added to Farm → Expenses as {t === 'VACCINATION' || t === 'DEWORMING' ? 'Medicine' : 'Vet'} for this animal.
      </Text>
      <DateField label="Next due / follow-up (creates a reminder)" value={nextDue} onChange={setNextDue} optional />
      <Button title={record ? 'Save changes' : 'Save record'} onPress={() => save.mutate()} loading={save.isPending} />
    </Screen>
  );
}

// ------------------------------------------------------------------ Medication
const ROUTES: MedRoute[] = ['ORAL', 'INJECTION_IM', 'INJECTION_SC', 'INJECTION_IV', 'TOPICAL', 'POUR_ON', 'INTRAMAMMARY', 'OTHER'];
const ROUTE_LABELS: Partial<Record<MedRoute, string>> = { INJECTION_IM: 'injection IM', INJECTION_SC: 'injection SC', INJECTION_IV: 'injection IV' };
const INTERVALS = ['6', '8', '12', '24', '48', '168'] as const;
const INTERVAL_LABELS = { '6': 'every 6h', '8': 'every 8h', '12': 'twice a day', '24': 'daily', '48': 'every 2 days', '168': 'weekly' };

export function AddMedicationScreen({ route, navigation }: ScreenProps<'AddMedication'>) {
  const { animalId, medication: med } = route.params;
  const { user } = useAuth();
  const v = (x: string | number | null | undefined) => (x == null ? '' : String(x));
  const presetInterval = med ? (INTERVALS as readonly string[]).includes(String(med.intervalHours)) ? (String(med.intervalHours) as (typeof INTERVALS)[number]) : null : '24';
  const [f, setF] = useState({
    name: med?.name || '', dosage: med?.dosage || '', purpose: v(med?.purpose), totalDoses: med ? v(med.totalDoses) : '5',
    withdrawalDays: v(med?.withdrawalDays), prescribedBy: v(med?.prescribedBy), instructions: v(med?.instructions),
    customInterval: med && !presetInterval ? String(med.intervalHours) : '', cost: v(med?.cost),
  });
  const [routeType, setRouteType] = useState<MedRoute>(med?.route || 'ORAL');
  const [interval, setInterval] = useState<(typeof INTERVALS)[number] | null>(presetInterval);
  const [start, setStart] = useState<Date | null>(med ? new Date(med.startAt) : new Date());
  const [alerts, setAlerts] = useState(med?.alertsEnabled ?? true);
  const [stockItem, setStockItem] = useState<number | null>(med?.inventoryItemId ?? null);
  const [doseAmount, setDoseAmount] = useState(v(med?.doseAmount));
  const animalQ = useQuery({ queryKey: ['animal', animalId], queryFn: () => animalsApi.get(animalId) });
  const set = (k: keyof typeof f) => (val: string) => setF((x) => ({ ...x, [k]: val }));
  const save = useSave(
    async () => {
      const body = {
        ...(stockItem ? { inventoryItemId: stockItem, doseAmount: num(doseAmount) } : { inventoryItemId: null }),
        name: f.name.trim(), dosage: f.dosage.trim(), route: routeType, purpose: str(f.purpose),
        intervalHours: interval ? Number(interval) : num(f.customInterval), startAt: (start || new Date()).toISOString(),
        totalDoses: num(f.totalDoses), withdrawalDays: num(f.withdrawalDays), prescribedBy: str(f.prescribedBy),
        instructions: str(f.instructions), alertsEnabled: alerts, cost: stockItem ? null : num(f.cost),
      };
      if (med) await medsApi.update(animalId, med.id, body);
      else await medsApi.add(animalId, body);
      await syncDoseAlerts().catch(() => {});
    },
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={med ? 'Edit\n**medicine**' : 'Start a\n**medicine** course'} />
      <Field label="Medicine name *" value={f.name} onChangeText={set('name')} placeholder="e.g. Oxytetracycline LA" />
      <Field label="Dose *" value={f.dosage} onChangeText={set('dosage')} placeholder="e.g. 10 ml or 20 mg/kg" />
      <Chips label="Route" options={ROUTES} value={routeType} onChange={setRouteType} labels={ROUTE_LABELS} />
      <Chips label="How often" options={INTERVALS} value={interval} onChange={setInterval} labels={INTERVAL_LABELS} />
      {!interval ? <Field label="Custom interval (hours)" value={f.customInterval} onChangeText={set('customInterval')} keyboardType="number-pad" /> : null}
      <Button small variant="ghost" title={interval ? 'Custom interval' : 'Use presets'} onPress={() => setInterval(interval ? null : '24')} style={{ alignSelf: 'flex-start', marginBottom: spacing.md }} />
      <DateField label="First dose" value={start} onChange={setStart} mode="datetime" />
      <Field label="Number of doses (leave empty for ongoing)" value={f.totalDoses} onChangeText={set('totalDoses')} keyboardType="number-pad" />
      {med ? <Text style={[type.tiny, { marginTop: -spacing.sm, marginBottom: spacing.md }]}>Changing the schedule re-plans the doses that haven't been given yet.</Text> : null}
      <Field label="Purpose" value={f.purpose} onChangeText={set('purpose')} />
      <Field label="Meat/milk withdrawal (days)" value={f.withdrawalDays} onChangeText={set('withdrawalDays')} keyboardType="number-pad" />
      <Field label="Prescribed by" value={f.prescribedBy} onChangeText={set('prescribedBy')} />
      <Field label="Instructions" value={f.instructions} onChangeText={set('instructions')} multiline />
      <StockPicker ownerId={animalQ.data?.animal.ownerId} itemId={stockItem} onItem={setStockItem} amount={doseAmount} onAmount={setDoseAmount} doses={num(f.totalDoses) ?? undefined} />
      {!stockItem ? (
        <>
          <Field label={`Cost of the course (${user?.currency || 'USD'})`} value={f.cost} onChangeText={set('cost')} keyboardType="decimal-pad" placeholder="optional" />
          <Text style={[type.tiny, { marginTop: -spacing.sm, marginBottom: spacing.md }]}>Added to Farm → Expenses as Medicine. Medicine from stock was counted when you bought it.</Text>
        </>
      ) : null}
      <Toggle icon="notifications-outline" label="Dose alerts" value={alerts} onChange={setAlerts} />
      <Button
        title={med ? 'Save changes' : 'Start course'}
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
      <BackBar
        onBack={() => navigation.goBack()}
        title="Medicine"
        right={canEdit ? <IconButton icon="create-outline" onPress={() => navigation.navigate('AddMedication', { animalId, medication: m })} accessibilityLabel="Edit medicine" /> : undefined}
      />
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
type NewbornDraft = { key: number; name: string; tagNumber: string; gender: 'FEMALE' | 'MALE' | 'UNKNOWN'; weightKg: string };
const YOUNG: Partial<Record<Species, string>> = { COW: 'calf', BUFFALO: 'calf', GOAT: 'kid', SHEEP: 'lamb', CAMEL: 'calf', HORSE: 'foal', DONKEY: 'foal', DOG: 'puppy', CAT: 'kitten', RABBIT: 'kit' };

export function AddReproductionScreen({ route, navigation }: ScreenProps<'AddReproduction'>) {
  const { animalId, record } = route.params;
  const [ev, setEv] = useState<ReproEvent>(record?.eventType || 'HEAT');
  const [date, setDate] = useState<Date | null>(record ? new Date(record.eventDate) : new Date());
  const [due, setDue] = useState<Date | null>(record?.expectedDueDate ? new Date(record.expectedDueDate) : null);
  const [result, setResult] = useState<'POSITIVE' | 'NEGATIVE' | 'UNCERTAIN' | null>(record?.pregnancyResult ?? null);
  const v = (x: string | number | null | undefined) => (x == null ? '' : String(x));
  const [f, setF] = useState({ sireInfo: v(record?.sireInfo), offspringCount: v(record?.offspringCount), complications: v(record?.complications), notes: v(record?.notes) });
  const set = (k: keyof typeof f) => (val: string) => setF((x) => ({ ...x, [k]: val }));
  // Newborns to register as animals (new births only).
  const mother = useQuery({ queryKey: ['animal', animalId], queryFn: () => animalsApi.get(animalId) });
  const dam = mother.data?.animal;
  const young = (dam && YOUNG[dam.species]) || 'baby';
  const [kids, setKids] = useState<NewbornDraft[]>([]);
  const [sireId, setSireId] = useState<number | null>(null);
  const males = useQuery({
    queryKey: ['animals', 'males', dam?.species],
    queryFn: () => animalsApi.list({ status: 'ACTIVE', species: dam!.species }),
    enabled: !!dam && ev === 'BIRTH' && !record,
  });
  const sires = (males.data?.items || []).filter((a) => a.gender === 'MALE' && a.ownerId === dam?.ownerId);
  const addKid = () =>
    setKids((k) => [...k, { key: Date.now(), name: `${dam?.name || 'New'} ${young} ${k.length + 1}`, tagNumber: '', gender: 'FEMALE', weightKg: '' }]);
  const setKid = (key: number, patch: Partial<NewbornDraft>) => setKids((k) => k.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const save = useSave(
    async () => {
      const body = {
        eventType: ev, eventDate: (date || new Date()).toISOString(), sireInfo: str(f.sireInfo),
        pregnancyResult: ev === 'PREGNANCY_CHECK' ? result : null, expectedDueDate: due?.toISOString() ?? null,
        offspringCount: ev === 'BIRTH' ? num(f.offspringCount) : null, complications: str(f.complications), notes: str(f.notes),
      };
      if (record) return reproductionApi.update(animalId, record.id, body);
      const res = await reproductionApi.add(animalId, {
        ...body,
        ...(ev === 'BIRTH' && {
          sireId,
          offspring: kids.filter((k) => k.name.trim()).map((k) => ({ name: k.name.trim(), tagNumber: str(k.tagNumber), gender: k.gender, weightKg: num(k.weightKg) })),
        }),
      });
      if (res.offspring?.length) Alert.alert('Newborns added', `${res.offspring.map((a) => a.name).join(', ')} ${res.offspring.length === 1 ? 'is' : 'are'} now in your animals.`);
      return res;
    },
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={record ? 'Edit\n**breeding** event' : 'Record a\n**breeding** event'} />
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
      {ev === 'BIRTH' && record ? <Field label="Number of offspring" value={f.offspringCount} onChangeText={set('offspringCount')} keyboardType="number-pad" /> : null}
      {ev === 'BIRTH' && !record ? (
        <Section title={`Newborn ${young}s`}>
          <Text style={[type.small, { marginBottom: spacing.md }]}>
            Each {young} is added to your animals with {dam?.name || 'the mother'} as its mother, the same breed, and today's date as its birthday.
          </Text>
          {kids.map((k, i) => (
            <Card key={k.key} tone={i % 2 ? 'sky' : 'lime'}>
              <View style={styles.rowBetween}>
                <Text style={type.h3}>{titleCase(young)} {i + 1}</Text>
                <Button small variant="ghost" icon="close" title="Remove" onPress={() => setKids((all) => all.filter((x) => x.key !== k.key))} />
              </View>
              <Field label="Name" value={k.name} onChangeText={(t) => setKid(k.key, { name: t })} />
              <Chips options={['FEMALE', 'MALE', 'UNKNOWN'] as const} value={k.gender} onChange={(g) => setKid(k.key, { gender: g })} />
              <View style={[styles.row, { gap: spacing.sm }]}>
                <View style={{ flex: 1 }}><Field label="Tag (optional)" value={k.tagNumber} onChangeText={(t) => setKid(k.key, { tagNumber: t })} /></View>
                <View style={{ flex: 1 }}><Field label="Birth weight kg" value={k.weightKg} onChangeText={(t) => setKid(k.key, { weightKg: t })} keyboardType="decimal-pad" /></View>
              </View>
            </Card>
          ))}
          <Button variant="outline" icon="add" title={`Add a ${young}`} onPress={addKid} style={{ marginBottom: spacing.md }} />
          {sires.length ? (
            <Chips
              label="Father (optional)"
              options={['0', ...sires.map((a) => String(a.id))]}
              labels={{ 0: 'Not on this farm', ...Object.fromEntries(sires.map((a) => [String(a.id), a.name])) }}
              value={String(sireId ?? 0)}
              onChange={(val) => setSireId(Number(val) || null)}
            />
          ) : null}
          {!sireId ? <Field label="Sire (if not on the farm)" value={f.sireInfo} onChangeText={set('sireInfo')} /> : null}
          {!kids.length ? <Field label="Number born (if you don't add them as animals)" value={f.offspringCount} onChangeText={set('offspringCount')} keyboardType="number-pad" /> : null}
        </Section>
      ) : null}
      {['BIRTH', 'ABORTION'].includes(ev) ? <Field label="Complications" value={f.complications} onChangeText={set('complications')} multiline /> : null}
      <Field label="Notes" value={f.notes} onChangeText={set('notes')} multiline />
      <Button title={record ? 'Save changes' : ev === 'BIRTH' && kids.length ? `Save birth and add ${kids.length} ${young}${kids.length > 1 ? 's' : ''}` : 'Save event'} onPress={() => save.mutate()} loading={save.isPending} />
    </Screen>
  );
}

// ------------------------------------------------------------------ Note / feeding
export function AddNoteScreen({ route, navigation }: ScreenProps<'AddNote'>) {
  const { animalId, activity } = route.params;
  const [kind, setKind] = useState<'NOTE' | 'FEEDING'>(activity?.type === 'FEEDING' ? 'FEEDING' : 'NOTE');
  const [title, setTitle] = useState(activity?.title || '');
  const [desc, setDesc] = useState(activity?.description || '');
  const [at, setAt] = useState<Date | null>(activity ? new Date(activity.occurredAt) : new Date());
  const save = useSave(
    () => {
      const body = { type: kind, title: title.trim(), description: str(desc), occurredAt: (at || new Date()).toISOString() };
      return activity ? animalsApi.updateNote(animalId, activity.id, body) : animalsApi.addNote(animalId, body);
    },
    () => navigation.goBack(),
  );
  return (
    <Screen>
      <FormHeader onBack={() => navigation.goBack()} title={activity ? 'Edit\n**timeline** entry' : 'Add to the\n**timeline**'} />
      <Chips options={['NOTE', 'FEEDING'] as const} value={kind} onChange={setKind} />
      <Field label="Title *" value={title} onChangeText={setTitle} placeholder={kind === 'FEEDING' ? 'e.g. Switched to silage + 2 kg concentrate' : 'e.g. Moved to north paddock'} />
      <Field label="Details" value={desc} onChangeText={setDesc} multiline />
      <DateField label="When" value={at} onChange={setAt} mode="datetime" />
      <Button title={activity ? 'Save changes' : 'Add to timeline'} onPress={() => (title.trim() ? save.mutate() : Alert.alert('Title is required'))} loading={save.isPending} />
    </Screen>
  );
}
