/**
 * Flocks: birds kept as a group (layers, broilers, desi chickens, ducks...).
 * One headcount that moves with deaths, sales and additions, daily egg
 * collection, and feed taken from stock.
 */
import React, { useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { farmApi, flocksApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { Flock, FlockEvent, FlockEventType, FlockPurpose } from '../api/types';
import {
  AnimatedNumber, BackBar, Badge, Button, Card, Chips, DateField, Empty, ErrorView, FadeIn, Field, IconButton, Loading,
  PressableScale, RichTitle, Screen, Section, styles,
} from '../components/UI';
import StackedBarChart from '../components/StackedBarChart';
import { Icon, MIcon, type MdiName } from '../components/Icon';
import { askForMedia } from '../components/Media';
import { mediaUri } from '../config';
import { colors, spacing, toneAt, type } from '../theme';
import { fmtDate, relative, titleCase } from '../utils/format';
import { fmtMoney, fmtNum } from '../utils/money';
import { useAuth } from '../auth/AuthContext';
import { useHerds } from './FarmScreens';
import type { RootStackParamList, ScreenProps } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;
const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
const str = (s: string) => (s.trim() === '' ? null : s.trim());

export const EVENT_META: Record<FlockEventType, { label: string; verb: string; icon: MdiName; color: string }> = {
  EGGS: { label: 'Eggs', verb: 'Eggs collected', icon: 'egg-outline', color: '#F4D58D' },
  DIED: { label: 'Died', verb: 'Deaths', icon: 'heart-broken-outline', color: '#F3A9A0' },
  FEED: { label: 'Feed', verb: 'Feed given', icon: 'barley', color: '#B9DB6C' },
  SOLD: { label: 'Sold', verb: 'Birds sold', icon: 'cash-multiple', color: '#A9D8C0' },
  ADDED: { label: 'Add birds', verb: 'Birds added', icon: 'plus-circle-outline', color: '#A8B3F4' },
  CULLED: { label: 'Culled', verb: 'Culled', icon: 'content-cut', color: '#E3B7A0' },
  NOTE: { label: 'Note', verb: 'Note', icon: 'note-text-outline', color: '#D6CBB8' },
};
const ACTIONS: FlockEventType[] = ['EGGS', 'DIED', 'FEED', 'SOLD', 'ADDED', 'CULLED', 'NOTE'];
const PURPOSES: FlockPurpose[] = ['LAYERS', 'BROILERS', 'BREEDERS', 'MIXED', 'OTHER'];
const BIRD_TYPES = ['Layer hens', 'Broilers', 'Desi chicken', 'Ducks', 'Quail', 'Turkeys', 'Pigeons'];
const CAUSES = ['Disease', 'Heat', 'Cold', 'Predator', 'Injury', 'Unknown'];

/** Weeks old today, from the age when the flock started. */
const ageWeeks = (f: Flock) => (f.ageWeeksAtStart == null ? null : f.ageWeeksAtStart + Math.floor((Date.now() - new Date(f.startDate).getTime()) / (7 * 86400000)));

function FlockAvatar({ flock, size = 56 }: { flock: Flock; size?: number }) {
  if (flock.photoUrl) return <Image source={{ uri: mediaUri(flock.photoUrl) }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.border }} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border }}>
      <MIcon name={flock.purpose === 'BROILERS' ? 'food-drumstick-outline' : 'egg-outline'} size={size * 0.45} />
    </View>
  );
}

function FlockCard({ f, index, currency, onPress }: { f: Flock; index: number; currency: string; onPress: () => void }) {
  const s = f.stats;
  const age = ageWeeks(f);
  return (
    <Card tone={toneAt(index)} index={index} onPress={onPress}>
      <View style={styles.row}>
        <FlockAvatar flock={f} />
        <View style={{ flex: 1 }}>
          <Text style={[type.h2, { fontSize: 21 }]} numberOfLines={1}>{f.name}</Text>
          <Text style={type.small} numberOfLines={1}>
            {f.birdType || titleCase(f.purpose)}{age != null ? ` · ${age} weeks` : ''}{f.housing ? ` · ${f.housing}` : ''}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[type.number, { fontSize: 30, lineHeight: 34 }]}>{fmtNum(f.currentCount)}</Text>
          <Text style={type.tiny}>birds</Text>
        </View>
      </View>
      {s ? (
        <View style={[styles.row, { marginTop: spacing.md }]}>
          {[
            { label: 'Eggs today', value: fmtNum(s.eggsToday) },
            { label: 'Lay rate', value: s.layRate7dPct != null ? `${s.layRate7dPct}%` : '–' },
            { label: 'Died 7d', value: fmtNum(s.deaths7d), bad: s.deaths7d > 0 },
            { label: 'Feed 30d', value: fmtMoney(s.feedCost30d, currency, { compact: true }) },
          ].map((m) => (
            <View key={m.label} style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 14, padding: 8 }}>
              <Text style={[type.h3, { fontSize: 15, color: m.bad ? colors.danger : colors.ink }]} numberOfLines={1}>{m.value}</Text>
              <Text style={[type.tiny, { fontSize: 10 }]} numberOfLines={1}>{m.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

/** List shown on the Animals tab when "Flocks" is selected. */
export function FlocksPanel() {
  const nav = useNavigation<Nav>();
  const herds = useHerds();
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const owner = ownerId ?? herds[0]?.ownerId;
  const [status, setStatus] = useState<'ACTIVE' | 'CLOSED'>('ACTIVE');
  const q = useQuery({ queryKey: ['flocks', owner, status], queryFn: () => flocksApi.list({ ownerId: owner, status }), enabled: !!owner });
  const canEdit = herds.find((h) => h.ownerId === owner)?.canEdit ?? true;
  return (
    <View>
      {herds.length > 1 ? (
        <Chips options={herds.map((h) => String(h.ownerId))} labels={Object.fromEntries(herds.map((h) => [String(h.ownerId), h.name]))} value={String(owner)} onChange={(v) => setOwnerId(Number(v))} />
      ) : null}
      <Chips options={['ACTIVE', 'CLOSED'] as const} value={status} onChange={setStatus} labels={{ ACTIVE: 'Active', CLOSED: 'Closed' }} />
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} /> : null}
      {q.data?.items.map((f, i) => (
        <FlockCard key={f.id} f={f} index={i} currency={q.data.currency} onPress={() => nav.navigate('Flock', { flockId: f.id })} />
      ))}
      {q.data && !q.data.items.length ? (
        <Empty
          icon="egg-outline"
          text={status === 'ACTIVE' ? 'Keep chickens, ducks or other birds as a flock: one headcount, daily eggs, deaths and feed.' : 'No closed flocks.'}
          action={canEdit && status === 'ACTIVE' ? <Button title="Add a flock" icon="add" onPress={() => nav.navigate('FlockForm', { ownerId: owner })} /> : undefined}
        />
      ) : null}
    </View>
  );
}

// ================================================================== detail
export function FlockDetailScreen({ navigation, route }: ScreenProps<'Flock'>) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['flock', route.params.flockId], queryFn: () => flocksApi.get(route.params.flockId) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['flock', route.params.flockId] });
    qc.invalidateQueries({ queryKey: ['flocks'] });
    qc.invalidateQueries({ queryKey: ['farm'] });
  };
  const undo = useMutation({
    mutationFn: (eventId: number) => flocksApi.removeEvent(route.params.flockId, eventId),
    onSuccess: refresh,
    onError: (e) => Alert.alert('Could not undo', errorMessage(e)),
  });
  const update = useMutation({ mutationFn: (body: Record<string, unknown>) => flocksApi.update(route.params.flockId, body), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => flocksApi.remove(route.params.flockId),
    onSuccess: () => {
      refresh();
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not delete', errorMessage(e)),
  });
  const [uploading, setUploading] = useState(false);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { flock: f, stats: s, events, eggsDaily, deathCauses, currency, permissions } = q.data;
  const closed = f.status === 'CLOSED';
  const age = ageWeeks(f);
  const showEggs = f.purpose !== 'BROILERS' || s.eggsTotal > 0;
  const changePhoto = async () => {
    const picked = await askForMedia(f.photoUrl ? 'Change photo' : 'Add a photo', 'photo');
    if (!picked) return;
    setUploading(true);
    try {
      await flocksApi.setPhoto(f.id, picked.file);
      refresh();
    } catch (e) {
      Alert.alert('Upload failed', errorMessage(e));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar
        onBack={() => navigation.goBack()}
        right={permissions.edit ? <IconButton icon="create-outline" onPress={() => navigation.navigate('FlockForm', { flock: f })} accessibilityLabel="Edit flock" /> : undefined}
      />
      <FadeIn>
        <Card tone={closed ? 'white' : 'lime'}>
          <View style={styles.row}>
            <PressableScale onPress={permissions.edit ? changePhoto : undefined} disabled={!permissions.edit || uploading} accessibilityLabel="Flock photo">
              <FlockAvatar flock={f} size={64} />
              {permissions.edit ? (
                <View style={{ position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={uploading ? 'hourglass-outline' : 'camera'} size={13} color={colors.white} />
                </View>
              ) : null}
            </PressableScale>
            <View style={{ flex: 1 }}>
              <Text style={type.h2} numberOfLines={2}>{f.name}</Text>
              <Text style={[type.tiny, { color: colors.text }]}>
                {[f.birdType, titleCase(f.purpose), f.housing].filter(Boolean).join(' · ')}
              </Text>
              {closed ? <View style={{ marginTop: 4 }}><Badge text="Closed" color={colors.muted} /></View> : null}
            </View>
          </View>
          <View style={[styles.rowCenter, { alignItems: 'flex-end', marginTop: spacing.lg }]}>
            <AnimatedNumber value={f.currentCount} style={type.number} />
            <Text style={[type.h2, { marginLeft: 6, marginBottom: 8 }]}>birds</Text>
          </View>
          <Text style={type.small}>
            Started {fmtDate(f.startDate)} with {fmtNum(f.startCount)}{age != null ? ` · now ${age} weeks old` : ''}
          </Text>
          <View style={[styles.row, { marginTop: spacing.lg }]}>
            {[
              ...(showEggs ? [{ label: 'Eggs today', value: fmtNum(s.eggsToday) }, { label: 'Lay rate 7d', value: s.layRate7dPct != null ? `${s.layRate7dPct}%` : '–' }] : []),
              { label: 'Mortality', value: s.mortalityPct != null ? `${s.mortalityPct}%` : '0%', bad: (s.mortalityPct ?? 0) >= 5 },
              { label: 'Deaths 7d', value: fmtNum(s.deaths7d), bad: s.deaths7d > 0 },
            ].map((m) => (
              <View key={m.label} style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 16, padding: 10 }}>
                <Text style={[type.h3, { color: 'bad' in m && m.bad ? colors.danger : colors.ink }]} numberOfLines={1}>{m.value}</Text>
                <Text style={type.tiny}>{m.label}</Text>
              </View>
            ))}
          </View>
        </Card>
      </FadeIn>

      {permissions.edit && !closed ? (
        <FadeIn index={1}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md }}>
            {ACTIONS.map((t) => (
              <PressableScale
                key={t}
                onPress={() => navigation.navigate('FlockEvent', { flockId: f.id, type: t })}
                accessibilityLabel={EVENT_META[t].verb}
                style={{ width: '23%', alignItems: 'center', paddingVertical: 12, borderRadius: 18, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}
              >
                <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: EVENT_META[t].color, alignItems: 'center', justifyContent: 'center' }}>
                  <MIcon name={EVENT_META[t].icon} size={19} />
                </View>
                <Text style={[type.tiny, { marginTop: 6, color: colors.ink, fontWeight: '600' }]} numberOfLines={1}>{EVENT_META[t].label}</Text>
              </PressableScale>
            ))}
          </View>
        </FadeIn>
      ) : null}

      {showEggs ? (
        <Section title="Eggs, last 14 days">
          <Card>
            <StackedBarChart
              data={eggsDaily.map((d) => ({
                label: new Date(`${d.date}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric' }),
                values: [d.eggs, d.broken],
                tooltip: `${d.eggs} eggs${d.broken ? ` · ${d.broken} broken` : ''}`,
              }))}
              seriesColors={['#F4D58D', '#E3B7A0']}
              legend={['Good', 'Broken']}
              height={120}
            />
            <Text style={[type.small, { marginTop: spacing.sm }]}>
              {fmtNum(s.eggs7d)} eggs this week · {fmtNum(s.eggsTotal)} in total{s.brokenTotal ? ` · ${fmtNum(s.brokenTotal)} broken` : ''}
            </Text>
          </Card>
        </Section>
      ) : null}

      {s.died ? (
        <Section title="Why birds died">
          <Card>
            {deathCauses.map((c, i) => (
              <View key={c.cause} style={[styles.rowBetween, { paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }]}>
                <Text style={type.body}>{c.cause}</Text>
                <Text style={[type.h3, { color: colors.danger }]}>{fmtNum(c.count)}</Text>
              </View>
            ))}
            <Text style={[type.tiny, { marginTop: spacing.sm }]}>{fmtNum(s.died)} died of {fmtNum(s.birdsIn)} birds ({s.mortalityPct}%).</Text>
          </Card>
        </Section>
      ) : null}

      <Section title="Money">
        <Card>
          {[
            { label: 'Birds bought', value: s.purchaseTotal },
            { label: 'Feed, last 30 days', value: s.feedCost30d },
            { label: `Birds sold (${fmtNum(s.sold)})`, value: s.salesTotal, income: true },
          ].map((m, i) => (
            <View key={m.label} style={[styles.rowBetween, { paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }]}>
              <Text style={type.body}>{m.label}</Text>
              <Text style={[type.h3, { color: m.income ? colors.success : colors.ink }]}>{fmtMoney(m.value, currency)}</Text>
            </View>
          ))}
          <Text style={[type.tiny, { marginTop: spacing.sm }]}>Purchases are in Farm → Expenses. Feed is counted from stock at its average price.</Text>
        </Card>
      </Section>

      <Section title="History">
        {events.map((e, i) => (
          <EventRow
            key={e.id}
            e={e}
            index={i}
            currency={currency}
            canUndo={permissions.edit && !(e.type === 'ADDED' && e.note === 'Opening count')}
            onUndo={() =>
              Alert.alert('Undo this record?', e.type === 'FEED' ? 'The feed goes back into stock.' : ['DIED', 'SOLD', 'CULLED'].includes(e.type) ? 'The birds are added back to the headcount.' : undefined, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Undo', style: 'destructive', onPress: () => undo.mutate(e.id) },
              ])
            }
          />
        ))}
        {!events.length ? <Empty icon="time-outline" text="Nothing recorded yet." /> : null}
      </Section>

      {permissions.edit ? (
        <Button
          variant="outline"
          icon={closed ? 'refresh' : 'archive-outline'}
          title={closed ? 'Reopen flock' : 'Close flock (all sold or gone)'}
          onPress={() => update.mutate({ status: closed ? 'ACTIVE' : 'CLOSED' })}
          loading={update.isPending}
          style={{ marginTop: spacing.md }}
        />
      ) : null}
      {permissions.manage ? (
        <Button
          variant="ghost"
          icon="trash-outline"
          title="Delete flock"
          style={{ marginTop: spacing.sm }}
          onPress={() =>
            Alert.alert(`Delete ${f.name}?`, 'All its records are removed, its purchase costs leave expenses and used feed goes back into stock. To keep the history, close the flock instead.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() },
            ])
          }
        />
      ) : null}
    </Screen>
  );
}

function EventRow({ e, index, currency, canUndo, onUndo }: { e: FlockEvent; index: number; currency: string; canUndo: boolean; onUndo: () => void }) {
  const m = EVENT_META[e.type];
  const detail = (() => {
    switch (e.type) {
      case 'EGGS': return `${fmtNum(e.count ?? 0)} eggs${e.broken ? ` · ${e.broken} broken` : ''}`;
      case 'DIED': return `${fmtNum(e.count ?? 0)} died${e.cause ? ` · ${e.cause}` : ''}`;
      case 'CULLED': return `${fmtNum(e.count ?? 0)} culled${e.cause ? ` · ${e.cause}` : ''}`;
      case 'SOLD': return `${fmtNum(e.count ?? 0)} sold${e.amount ? ` for ${fmtMoney(e.amount, currency)}` : ''}`;
      case 'ADDED': return `${fmtNum(e.count ?? 0)} birds${e.amount ? ` · ${fmtMoney(e.amount, currency)}` : ''}`;
      case 'FEED': return `${fmtNum(e.quantity ?? 0)} ${e.item?.unit || ''} ${e.item?.name || 'feed'}${e.cost ? ` · ${fmtMoney(e.cost, currency)}` : ''}`;
      default: return e.note || '';
    }
  })();
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 10) * 40).springify()} exiting={FadeOut} layout={LinearTransition.springify()}>
      <View style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 20, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: m.color, alignItems: 'center', justifyContent: 'center' }}><MIcon name={m.icon} size={17} /></View>
        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <Text style={type.body} numberOfLines={2}>{detail}</Text>
          <Text style={type.tiny} numberOfLines={1}>
            {m.verb} · {relative(e.occurredAt)}{e.creator ? ` · ${e.creator.name}` : ''}{e.note && e.type !== 'NOTE' ? ` · ${e.note}` : ''}
          </Text>
        </View>
        {canUndo ? (
          <PressableScale onPress={onUndo} accessibilityLabel="Undo" style={{ padding: 4, marginLeft: 4 }}>
            <Icon name="arrow-undo-outline" size={18} color={colors.muted} />
          </PressableScale>
        ) : null}
      </View>
    </Animated.View>
  );
}

// ================================================================== add / edit flock
export function FlockFormScreen({ navigation, route }: ScreenProps<'FlockForm'>) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const editing = route.params?.flock;
  const [name, setName] = useState(editing?.name || '');
  const [birdType, setBirdType] = useState(editing?.birdType || 'Layer hens');
  const [purpose, setPurpose] = useState<FlockPurpose>(editing?.purpose || 'LAYERS');
  const [housing, setHousing] = useState(editing?.housing || '');
  const [count, setCount] = useState('');
  const [cost, setCost] = useState('');
  const [age, setAge] = useState(editing?.ageWeeksAtStart != null ? String(editing.ageWeeksAtStart) : '');
  const [start, setStart] = useState<Date | null>(editing ? new Date(editing.startDate) : new Date());
  const [notes, setNotes] = useState(editing?.notes || '');
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), birdType: str(birdType), purpose, housing: str(housing), ageWeeksAtStart: num(age), notes: str(notes) };
      return editing
        ? flocksApi.update(editing.id, body)
        : flocksApi.create({ ...body, ownerId: route.params?.ownerId, startCount: num(count), purchaseCost: num(cost), startDate: (start || new Date()).toISOString() });
    },
    onSuccess: (f) => {
      qc.invalidateQueries({ queryKey: ['flocks'] });
      qc.invalidateQueries({ queryKey: ['flock', f.id] });
      qc.invalidateQueries({ queryKey: ['farm'] });
      if (editing) navigation.goBack();
      else navigation.replace('Flock', { flockId: f.id });
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  const valid = name.trim() && (editing || (num(count) ?? 0) > 0);
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn><RichTitle text={editing ? 'Edit **flock**' : 'Add a\n**flock**'} size={34} /></FadeIn>
      <View style={{ marginTop: spacing.xl }}>
        <Field label="Name *" value={name} onChangeText={setName} placeholder="e.g. Layer shed A" />
        <Chips label="Birds" options={[...new Set([...BIRD_TYPES, birdType])]} value={birdType} onChange={setBirdType} />
        <Field label="Or type the kind of bird" value={birdType} onChangeText={setBirdType} />
        <Chips label="Kept for" options={PURPOSES} value={purpose} onChange={setPurpose} labels={{ LAYERS: 'Eggs', BROILERS: 'Meat', BREEDERS: 'Breeding', MIXED: 'Eggs + meat', OTHER: 'Other' }} />
        {!editing ? (
          <>
            <View style={[styles.row, { gap: spacing.sm }]}>
              <View style={{ flex: 1 }}><Field label="How many birds *" value={count} onChangeText={setCount} keyboardType="number-pad" /></View>
              <View style={{ flex: 1 }}><Field label={`Cost (${user?.currency || 'USD'})`} value={cost} onChangeText={setCost} keyboardType="decimal-pad" placeholder="optional" /></View>
            </View>
            <Text style={[type.tiny, { marginTop: -spacing.sm, marginBottom: spacing.md }]}>The cost is added to Farm → Expenses (Animals).</Text>
            <DateField label="Date they arrived" value={start} onChange={setStart} />
          </>
        ) : null}
        <Field label="Age when they arrived (weeks)" value={age} onChangeText={setAge} keyboardType="number-pad" placeholder="e.g. 1 for chicks, 18 for point-of-lay" />
        <Field label="Shed / housing" value={housing} onChangeText={setHousing} placeholder="optional" />
        <Field label="Notes" value={notes} onChangeText={setNotes} multiline />
        <Button title={editing ? 'Save changes' : 'Add flock'} icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={!valid} />
      </View>
    </Screen>
  );
}

// ================================================================== record an event
export function FlockEventScreen({ navigation, route }: ScreenProps<'FlockEvent'>) {
  const qc = useQueryClient();
  const { flockId } = route.params;
  const [t, setT] = useState<FlockEventType>(route.params.type);
  const flockQ = useQuery({ queryKey: ['flock', flockId], queryFn: () => flocksApi.get(flockId) });
  const flock = flockQ.data?.flock;
  const feedQ = useQuery({
    queryKey: ['farm', 'items', flock?.ownerId, 'feed'],
    queryFn: () => farmApi.items({ ownerId: flock!.ownerId }),
    enabled: !!flock && t === 'FEED',
  });
  const feeds = (feedQ.data?.items || []).filter((i) => i.category === 'FEED' || i.category === 'SUPPLEMENT');
  const [count, setCount] = useState('');
  const [broken, setBroken] = useState('');
  const [cause, setCause] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [itemId, setItemId] = useState<number | null>(null);
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [at, setAt] = useState<Date | null>(new Date());
  const item = feeds.find((i) => i.id === itemId);
  const save = useMutation({
    mutationFn: () =>
      flocksApi.addEvent(flockId, {
        type: t,
        occurredAt: (at || new Date()).toISOString(),
        count: num(count),
        broken: t === 'EGGS' ? num(broken) : null,
        cause: ['DIED', 'CULLED'].includes(t) ? cause : null,
        amount: ['SOLD', 'ADDED'].includes(t) ? num(amount) : null,
        itemId: t === 'FEED' ? itemId : null,
        quantity: t === 'FEED' ? num(qty) : null,
        note: str(note),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['flock', flockId] });
      qc.invalidateQueries({ queryKey: ['flocks'] });
      qc.invalidateQueries({ queryKey: ['farm'] });
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  if (!flock) return <Loading />;
  const n = num(count) ?? 0;
  const valid =
    t === 'FEED' ? !!itemId && (num(qty) ?? 0) > 0 :
    t === 'NOTE' ? !!note.trim() :
    t === 'EGGS' ? n > 0 || (num(broken) ?? 0) > 0 :
    n > 0;
  const removing = ['DIED', 'SOLD', 'CULLED'].includes(t);
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} title={flock.name} />
      <FadeIn><RichTitle text={`**${EVENT_META[t].verb}**`} size={34} /></FadeIn>
      <Chips options={ACTIONS} value={t} onChange={setT} labels={Object.fromEntries(ACTIONS.map((a) => [a, EVENT_META[a].label]))} />
      <Text style={[type.small, { marginBottom: spacing.md }]}>{fmtNum(flock.currentCount)} birds in the flock now.</Text>

      {t === 'EGGS' ? (
        <View style={[styles.row, { gap: spacing.sm }]}>
          <View style={{ flex: 1 }}><Field label="Good eggs" value={count} onChangeText={setCount} keyboardType="number-pad" autoFocus /></View>
          <View style={{ flex: 1 }}><Field label="Broken / cracked" value={broken} onChangeText={setBroken} keyboardType="number-pad" /></View>
        </View>
      ) : null}
      {['DIED', 'SOLD', 'CULLED', 'ADDED'].includes(t) ? (
        <Field label="How many birds" value={count} onChangeText={setCount} keyboardType="number-pad" autoFocus />
      ) : null}
      {removing && n > flock.currentCount ? <Text style={[type.small, { color: colors.danger, marginTop: -spacing.sm }]}>The flock only has {flock.currentCount} birds.</Text> : null}
      {['DIED', 'CULLED'].includes(t) ? (
        <>
          <Chips label={t === 'DIED' ? 'Cause' : 'Reason'} options={CAUSES} value={cause} onChange={setCause} />
          <Field label="Or describe" value={cause ?? ''} onChangeText={(v) => setCause(v || null)} placeholder="optional" />
        </>
      ) : null}
      {t === 'SOLD' ? <Field label="Total received" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="optional" /> : null}
      {t === 'ADDED' ? (
        <>
          <Field label="Total cost" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="optional" />
          <Text style={[type.tiny, { marginTop: -spacing.sm, marginBottom: spacing.md }]}>Added to Farm → Expenses.</Text>
        </>
      ) : null}
      {t === 'FEED' ? (
        feeds.length ? (
          <>
            <Chips label="Feed from stock" options={feeds.map((i) => String(i.id))} labels={Object.fromEntries(feeds.map((i) => [String(i.id), `${i.name} (${fmtNum(i.quantity)} ${i.unit})`]))} value={itemId ? String(itemId) : null} onChange={(v) => setItemId(Number(v))} />
            <Field label={`Amount given${item ? ` (${item.unit})` : ''}`} value={qty} onChangeText={setQty} keyboardType="decimal-pad" />
            {item && num(qty) ? (
              <Card tone="lime">
                <Text style={type.h3}>{fmtMoney((num(qty) ?? 0) * item.avgUnitCost, feedQ.data!.currency)}</Text>
                <Text style={type.small}>{fmtNum(Math.max(0, item.quantity - (num(qty) ?? 0)))} {item.unit} will be left · {flock.currentCount ? `${fmtNum(((num(qty) ?? 0) * 1000) / flock.currentCount)} g per bird` : ''}</Text>
              </Card>
            ) : null}
          </>
        ) : (
          <Empty icon="cube-outline" text="No feed in stock yet. Add your feed in Farm → Stock first, then record what the flock eats from it." action={<Button small title="Add feed to stock" icon="add" onPress={() => navigation.navigate('ItemForm', { ownerId: flock.ownerId })} />} />
        )
      ) : null}
      <DateField label="When" value={at} onChange={setAt} mode="datetime" />
      <Field label={t === 'NOTE' ? 'Note *' : 'Note'} value={note} onChangeText={setNote} multiline={t === 'NOTE'} placeholder={t === 'NOTE' ? 'e.g. Vaccinated against Newcastle disease' : 'optional'} />
      <Button title="Save" icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={!valid || (removing && n > flock.currentCount)} />
    </Screen>
  );
}

export { FlockAvatar };
