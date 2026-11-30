import React, { useEffect, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeInRight, LinearTransition } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, weatherApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { HerdWeather, StressLevel, WeatherDay } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import {
  AnimatedNumber, BackBar, Button, Card, Chips, Empty, ErrorView, FadeIn, Field, Loading, PressableScale, RichTitle, Screen,
  Section, styles,
} from '../components/UI';
import { KIND_ICON, LEVEL, ThiGauge, WeatherIcon } from '../components/WeatherIcon';
import { Icon, MIcon, SPECIES_ICON } from '../components/Icon';
import { useAiProvider } from '../components/ProviderSwitch';
import { colors, radius, spacing, type } from '../theme';
import type { RootStackParamList, ScreenProps } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;
const dayName = (date: string, i: number) =>
  i === 0 ? 'Today' : i === 1 ? 'Tmrw' : new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
const r0 = (n?: number | null) => (n == null ? '–' : Math.round(n));

function LevelPill({ level, kind }: { level: StressLevel; kind?: 'HEAT' | 'COLD' }) {
  const l = LEVEL[level];
  return (
    <View style={[styles.rowCenter, { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: l.bg }]}>
      {kind ? <Icon name={kind === 'HEAT' ? 'thermometer' : 'snow'} size={11} color={l.color} /> : <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: l.color }} />}
      <Text style={[type.tiny, { marginLeft: 4, fontWeight: '700', color: l.color }]}>{level === 'NONE' ? l.label : `${l.label} ${kind === 'COLD' ? 'cold' : 'heat'}`}</Text>
    </View>
  );
}

const dayLevel = (d: WeatherDay): { level: StressLevel; kind?: 'HEAT' | 'COLD' } =>
  d.heat === 'NONE' && d.cold === 'NONE' ? { level: 'NONE' } : LEVEL_RANK[d.heat] >= LEVEL_RANK[d.cold] ? { level: d.heat, kind: 'HEAT' } : { level: d.cold, kind: 'COLD' };
const LEVEL_RANK: Record<StressLevel, number> = { NONE: 0, MILD: 1, MODERATE: 2, SEVERE: 3, EMERGENCY: 4 };

// ------------------------------------------------------------------ dashboard card
export function WeatherCard({ index = 0 }: { index?: number }) {
  const nav = useNavigation<Nav>();
  const q = useQuery({ queryKey: ['weather', 'default'], queryFn: () => weatherApi.get(), staleTime: 10 * 60_000, retry: 1 });
  if (q.isLoading) return null;
  if (q.error) return null; // weather is a bonus; never block the dashboard
  const w = q.data!;
  if (!w.location) {
    return (
      <Card tone="sky" index={index} onPress={() => nav.navigate('FarmLocation')}>
        <View style={styles.row}>
          <WeatherIcon icon="partly-sunny" size={48} />
          <View style={{ flex: 1 }}>
            <Text style={type.h3}>Heat & cold care</Text>
            <Text style={[type.tiny, { color: colors.text }]}>Set your farm location to get weather-based advice and alerts for your herd.</Text>
          </View>
          <Icon name="chevron-forward" size={18} />
        </View>
      </Card>
    );
  }
  const c = w.current!;
  const peak = w.peak!;
  const days = w.days!.slice(0, 5);
  const tone = peak.level === 'NONE' ? 'lime' : LEVEL_RANK[peak.cold] > LEVEL_RANK[peak.heat] ? 'sky' : 'peach';
  return (
    <Card tone={tone} index={index} onPress={() => nav.navigate('Weather', { ownerId: w.herdOwner.id })}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <View style={styles.rowCenter}>
            <Icon name="location-outline" size={13} color={colors.text} />
            <Text style={[type.tiny, { color: colors.text, marginLeft: 3 }]} numberOfLines={1}>{w.location.name.split(',')[0]}</Text>
          </View>
          <View style={[styles.rowCenter, { marginTop: 4 }]}>
            <AnimatedNumber value={Math.round(c.temp)} style={type.number} />
            <Text style={[type.h2, { marginTop: -14 }]}>°</Text>
            <View style={{ marginLeft: spacing.md }}>
              <Text style={type.body}>{c.condition}</Text>
              <Text style={type.tiny}>Feels {Math.round(c.feelsLike)}° · {c.humidity}% humid</Text>
            </View>
          </View>
        </View>
        <WeatherIcon icon={c.icon} size={64} />
      </View>
      <Text style={[type.small, { color: colors.text, marginTop: spacing.sm }]} numberOfLines={2}>{w.headline}</Text>
      <View style={[styles.rowBetween, { marginTop: spacing.md }]}>
        {days.map((d, i) => {
          const dl = dayLevel(d);
          return (
            <Animated.View key={d.date} entering={FadeInRight.delay(120 + i * 60).springify()} style={{ alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 16, paddingVertical: 8, width: '18.5%' }}>
              <Text style={[type.tiny, { color: colors.text, fontWeight: '600' }]}>{dayName(d.date, i)}</Text>
              <WeatherIcon icon={d.icon} size={24} />
              <Text style={[type.tiny, { color: colors.ink, fontWeight: '700' }]}>{r0(d.tempMax)}°</Text>
              <Text style={type.tiny}>{r0(d.tempMin)}°</Text>
              <View style={{ width: 14, height: 4, borderRadius: 2, marginTop: 3, backgroundColor: LEVEL[dl.level].color, opacity: dl.level === 'NONE' ? 0.35 : 1 }} />
            </Animated.View>
          );
        })}
      </View>
    </Card>
  );
}

// ------------------------------------------------------------------ weather screen
export function WeatherScreen({ navigation, route }: ScreenProps<'Weather'>) {
  const [ownerId, setOwnerId] = useState<number | undefined>(route.params?.ownerId);
  const q = useQuery({ queryKey: ['weather', ownerId ?? 'default'], queryFn: () => weatherApi.get(ownerId) });
  const w = q.data;
  useEffect(() => {
    if (!ownerId && w?.herdOwner) setOwnerId(w.herdOwner.id);
  }, [ownerId, w?.herdOwner]);

  if (q.isLoading) return <Loading />;
  if (q.error || !w) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar
        onBack={() => navigation.goBack()}
        right={w.canEditLocation ? <Button small variant="outline" icon="location-outline" title="Location" onPress={() => navigation.navigate('FarmLocation')} /> : undefined}
      />
      <FadeIn>
        <RichTitle text={'Weather &\n**herd care**'} size={36} />
      </FadeIn>
      {w.herds.length > 1 ? (
        <FadeIn index={1} style={{ marginTop: spacing.lg }}>
          <Chips
            options={w.herds.map((h) => String(h.ownerId))}
            labels={Object.fromEntries(w.herds.map((h) => [String(h.ownerId), h.name]))}
            value={String(w.herdOwner.id)}
            onChange={(v) => setOwnerId(Number(v))}
          />
        </FadeIn>
      ) : null}
      {!w.location ? (
        <View style={{ marginTop: spacing.xl }}>
          <Empty
            icon="location-outline"
            text={w.canEditLocation ? 'Set your farm location to see heat and cold stress for your animals.' : `${w.herdOwner.name} hasn't set a farm location yet.`}
            action={w.canEditLocation ? <Button small title="Set location" icon="search" onPress={() => navigation.navigate('FarmLocation')} /> : undefined}
          />
        </View>
      ) : (
        <WeatherBody w={w} navigation={navigation} ownerId={w.herdOwner.id} />
      )}
    </Screen>
  );
}

function WeatherBody({ w, navigation, ownerId }: { w: HerdWeather; navigation: Nav; ownerId: number }) {
  const c = w.current!;
  const peak = w.peak!;
  const heatFirst = LEVEL_RANK[peak.heat] >= LEVEL_RANK[peak.cold];
  const tone = peak.level === 'NONE' ? 'lime' : heatFirst ? 'peach' : 'sky';
  return (
    <>
      <FadeIn index={1} style={{ marginTop: spacing.lg }}>
        <Card tone={tone}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <View style={styles.rowCenter}>
                <Icon name="location" size={13} />
                <Text style={[type.small, { marginLeft: 4, color: colors.ink }]} numberOfLines={1}>{w.location!.name}</Text>
              </View>
              <View style={[styles.rowCenter, { marginTop: spacing.sm }]}>
                <AnimatedNumber value={Math.round(c.temp)} style={[type.number, { fontSize: 64, lineHeight: 70 }]} />
                <Text style={[type.h1, { alignSelf: 'flex-start', marginTop: 6 }]}>°C</Text>
              </View>
              <Text style={type.body}>{c.condition} · feels {Math.round(c.feelsLike)}°</Text>
            </View>
            <WeatherIcon icon={c.icon} size={96} />
          </View>
          <View style={[styles.row, { marginTop: spacing.lg }]}>
            {[
              { icon: 'water-outline' as const, label: 'Humidity', value: `${c.humidity}%` },
              { icon: 'flag-outline' as const, label: 'Wind', value: `${Math.round(c.wind)} km/h` },
              { icon: 'thermometer-outline' as const, label: 'THI', value: c.thi != null ? String(c.thi) : '–' },
            ].map((m) => (
              <View key={m.label} style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.6)', borderRadius: 16, padding: 10 }}>
                <Icon name={m.icon} size={16} />
                <Text style={[type.h3, { marginTop: 4 }]}>{m.value}</Text>
                <Text style={type.tiny}>{m.label}</Text>
              </View>
            ))}
          </View>
          <Text style={[type.tiny, { marginTop: spacing.lg, color: colors.text }]}>Temperature-humidity index (THI) for cattle and buffalo. 72+ means heat stress</Text>
          <ThiGauge value={c.thi} />
        </Card>
      </FadeIn>

      <FadeIn index={2}>
        <Card tone="white">
          <View style={styles.row}>
            <View style={[styles.iconCircle, { backgroundColor: LEVEL[peak.level].bg }]}>
              <Icon name={peak.level === 'NONE' ? 'leaf-outline' : heatFirst ? 'thermometer' : 'snow'} size={18} color={LEVEL[peak.level].color} />
            </View>
            <Text style={[type.body, { flex: 1, fontWeight: '600' }]}>{w.headline}</Text>
          </View>
        </Card>
      </FadeIn>

      <Section title="7-day outlook">
        {w.days!.map((d, i) => {
          const dl = dayLevel(d);
          return (
            <Animated.View key={d.date} entering={FadeInDown.delay(i * 50).springify()}>
              <View style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 20, padding: 12, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
                <Text style={[type.body, { width: 52, fontWeight: '600' }]}>{dayName(d.date, i)}</Text>
                <WeatherIcon icon={d.icon} size={34} />
                <View style={{ flex: 1, marginLeft: spacing.sm }}>
                  <Text style={type.small}>{d.condition}{d.precipMm ? ` · ${d.precipMm} mm` : ''}</Text>
                  <View style={{ marginTop: 3 }}><LevelPill level={dl.level} kind={dl.kind} /></View>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={type.h3}>{r0(d.tempMax)}° <Text style={[type.small]}>{r0(d.tempMin)}°</Text></Text>
                  {d.thiMax != null ? <Text style={type.tiny}>THI {d.thiMax}</Text> : null}
                </View>
              </View>
            </Animated.View>
          );
        })}
      </Section>

      <Section title="What to do">
        {w.advice!.map((a, i) => (
          <Card key={a.kind} index={i} tone={a.kind === 'HEAT' ? 'peach' : a.kind === 'COLD' ? 'sky' : a.kind === 'GOOD' ? 'lime' : 'lavender'}>
            <View style={styles.rowBetween}>
              <View style={[styles.rowCenter, { flex: 1 }]}>
                <View style={styles.iconCircle}><Icon name={KIND_ICON[a.kind]} size={18} /></View>
                <Text style={[type.h3, { marginLeft: spacing.md, flex: 1 }]}>{a.title}</Text>
              </View>
              {a.kind === 'HEAT' || a.kind === 'COLD' ? <LevelPill level={a.level} kind={a.kind} /> : null}
            </View>
            <Text style={[type.small, { color: colors.text, marginTop: spacing.sm }]}>{a.detail}</Text>
            <View style={{ marginTop: spacing.sm }}>
              {a.tips.map((t) => (
                <View key={t} style={[styles.rowCenter, { alignItems: 'flex-start', marginTop: 6 }]}>
                  <Icon name="checkmark-circle" size={16} style={{ marginTop: 1 }} />
                  <Text style={[type.body, { flex: 1, marginLeft: 8, fontSize: 14 }]}>{t}</Text>
                </View>
              ))}
            </View>
          </Card>
        ))}
      </Section>

      {w.watch!.length ? (
        <Section title="Animals to watch">
          {w.watch!.map((a, i) => (
            <Card key={a.animalId} index={i} onPress={() => navigation.navigate('AnimalDetail', { animalId: a.animalId, tab: 'Assistant' })}>
              <View style={styles.row}>
                <View style={[styles.iconCircle, { backgroundColor: LEVEL[a.level].bg }]}><MIcon name={SPECIES_ICON[a.species] || 'paw'} size={20} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={type.h3}>{a.name}</Text>
                  <Text style={type.tiny}>{a.reasons.join(' · ')}</Text>
                </View>
                <LevelPill level={a.level} kind={a.kind} />
              </View>
            </Card>
          ))}
        </Section>
      ) : null}

      <AiPlan ownerId={ownerId} />
      <Text style={[type.tiny, { textAlign: 'center', marginTop: spacing.lg }]}>Forecast by Open-Meteo · thresholds are field guides, not a diagnosis</Text>
    </>
  );
}

function AiPlan({ ownerId }: { ownerId: number }) {
  const qc = useQueryClient();
  const { provider } = useAiProvider();
  const plan = useQuery({ queryKey: ['weather-plan', ownerId], queryFn: () => weatherApi.plan(ownerId) });
  const make = useMutation({
    mutationFn: (refresh: boolean) => weatherApi.makePlan(ownerId, provider, refresh),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['weather-plan', ownerId] }),
    onError: (e) => Alert.alert('AI plan', errorMessage(e)),
  });
  const p = plan.data?.plan;
  return (
    <Section title="AI care plan">
      {!p ? (
        <Card tone="lavender">
          <View style={styles.row}>
            <View style={styles.iconCircle}><Icon name="sparkles" size={18} /></View>
            <Text style={[type.body, { flex: 1 }]}>
              {plan.data?.aiEnabled === false
                ? 'Add an Anthropic or OpenAI key on the server to get a day-by-day AI care plan for this forecast.'
                : 'Let the AI vet turn this forecast into a 3-day plan: a work schedule for today, animals to watch, feed and shelter changes.'}
            </Text>
          </View>
          {plan.data?.aiEnabled !== false ? (
            <Button title={make.isPending ? 'Planning…' : 'Create AI plan'} icon="sparkles-outline" loading={make.isPending} onPress={() => make.mutate(false)} style={{ marginTop: spacing.lg }} />
          ) : null}
        </Card>
      ) : (
        <Animated.View entering={FadeInDown.springify()} layout={LinearTransition.springify()}>
          <Card tone="lavender">
            <Text style={type.h3}>{p.headline}</Text>
            {p.todaySchedule.map((s, i) => (
              <View key={i} style={[styles.rowCenter, { alignItems: 'flex-start', marginTop: spacing.md }]}>
                <View style={{ width: 92 }}><Text style={[type.tiny, { fontWeight: '700', color: colors.ink }]}>{s.time}</Text></View>
                <View style={{ width: 2, alignSelf: 'stretch', backgroundColor: colors.lavenderStrong, marginRight: 10 }} />
                <Text style={[type.small, { flex: 1, color: colors.text }]}>{s.action}</Text>
              </View>
            ))}
          </Card>
          {p.days.map((d, i) => (
            <Card key={d.date} index={i}>
              <Text style={type.tiny}>{d.date}</Text>
              <Text style={type.h3}>{d.focus}</Text>
              {d.actions.map((a) => <Text key={a} style={[type.small, { color: colors.text, marginTop: 4 }]}>• {a}</Text>)}
            </Card>
          ))}
          {[
            { title: 'Animals', items: p.animals.map((a) => `${a.name}: ${a.action} (${a.why})`) },
            { title: 'Feed & water', items: p.feedAndWater },
            { title: 'Shelter', items: p.shelter },
            { title: 'Call the vet if', items: p.callVetIf },
          ].filter((x) => x.items.length).map((x) => (
            <Card key={x.title}>
              <Text style={type.h3}>{x.title}</Text>
              {x.items.map((it) => <Text key={it} style={[type.small, { color: colors.text, marginTop: 4 }]}>• {it}</Text>)}
            </Card>
          ))}
          <Button small variant="outline" icon="refresh" title="Regenerate" loading={make.isPending} onPress={() => make.mutate(true)} style={{ alignSelf: 'flex-start' }} />
        </Animated.View>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ farm location
export function FarmLocationScreen({ navigation }: ScreenProps<'FarmLocation'>) {
  const { user, setUser } = useAuth();
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);
  const results = useQuery({ queryKey: ['geocode', debounced], queryFn: () => weatherApi.geocode(debounced), enabled: debounced.length >= 2, retry: 1 });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => authApi.updateMe(body),
    onSuccess: (u) => {
      setUser(u);
      qc.invalidateQueries({ queryKey: ['weather'] });
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });

  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn>
        <RichTitle text={'Farm\n**location**'} size={36} />
        <Text style={[type.small, { marginTop: spacing.sm, marginBottom: spacing.xl }]}>Used for the forecast, heat & cold stress advice and weather alerts for you and your team.</Text>
      </FadeIn>

      {user?.farmLocation ? (
        <FadeIn index={1}>
          <Card tone="lime">
            <View style={styles.row}>
              <View style={styles.iconCircle}><Icon name="location" size={18} /></View>
              <View style={{ flex: 1 }}>
                <Text style={type.h3}>{user.farmLocation}</Text>
                <Text style={type.tiny}>{user.farmLatitude?.toFixed(3)}, {user.farmLongitude?.toFixed(3)}</Text>
              </View>
              <Button small variant="ghost" title="Clear" onPress={() => save.mutate({ farmLocation: null, farmLatitude: null, farmLongitude: null })} />
            </View>
          </Card>
        </FadeIn>
      ) : null}

      <FadeIn index={2}>
        <Field label="Search town or village" value={query} onChangeText={setQuery} placeholder="e.g. Okara" autoCorrect={false} returnKeyType="search" />
      </FadeIn>
      {results.isFetching ? <Text style={[type.tiny, { marginBottom: spacing.md }]}>Searching…</Text> : null}
      {results.error && !results.isFetching ? (
        <Card tone="pink">
          <Text style={type.small}>{errorMessage(results.error)}</Text>
          <Button small variant="outline" icon="refresh" title="Try again" onPress={() => results.refetch()} style={{ alignSelf: 'flex-start', marginTop: spacing.sm }} />
        </Card>
      ) : null}
      {results.data?.map((p, i) => (
        <Animated.View key={`${p.latitude},${p.longitude}`} entering={FadeInDown.delay(i * 40).springify()}>
          <PressableScale
            onPress={() => save.mutate({ farmLocation: p.label, farmLatitude: p.latitude, farmLongitude: p.longitude }, { onSuccess: () => navigation.goBack() })}
            style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 20, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}
          >
            <Icon name="location-outline" size={18} />
            <View style={{ flex: 1, marginLeft: spacing.md }}>
              <Text style={type.body}>{p.name}</Text>
              <Text style={type.tiny}>{[p.region, p.country].filter(Boolean).join(', ')}</Text>
            </View>
            <Icon name="chevron-forward" size={16} color={colors.muted} />
          </PressableScale>
        </Animated.View>
      ))}
      {debounced.length >= 2 && results.data && !results.data.length ? <Empty icon="search-outline" text="No places found. Try the nearest town." /> : null}

      <Section title="Alerts">
        <View style={[styles.rowBetween, styles.toggle]}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <Text style={type.body}>Weather alerts</Text>
            <Text style={type.tiny}>Heat, cold and storm warnings for herds you belong to (app + email)</Text>
          </View>
          <Switch value={user?.weatherAlerts ?? true} onValueChange={(v) => save.mutate({ weatherAlerts: v })} trackColor={{ true: colors.ink, false: colors.border }} />
        </View>
      </Section>
      <Text style={[type.tiny, { textAlign: 'center' }]}>Heat and cold limits are set per species: cattle, buffalo, goats, sheep, camels, horses, donkeys, dogs, cats, poultry and rabbits.</Text>
    </Screen>
  );
}
