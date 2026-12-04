/**
 * Smart daily routine (suggested feed / milking / egg / lock-up alarms worked
 * out from the herd, sunrise and the heat or cold forecast) and the ringtone
 * settings.
 */
import React, { useMemo, useState } from 'react';
import { Alert, Platform, Text, View } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { alertsApi, authApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { AlarmMode, AlarmSound, RoutineCategory, RoutineSuggestion } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Chips, Loading, PressableScale, Section, Toggle, styles } from '../components/UI';
import { Icon, IonName } from '../components/Icon';
import { ALARM_SOUNDS, syncAlarms, testAlarm } from '../services/localAlerts';
import { colors, spacing, type } from '../theme';

const CAT: Record<RoutineCategory, { icon: IonName; color: string }> = {
  FEED: { icon: 'nutrition-outline', color: '#C77D1A' },
  WATER: { icon: 'water-outline', color: '#2E7DB8' },
  MILK: { icon: 'beaker-outline', color: '#6B5BD2' },
  EGGS: { icon: 'egg-outline', color: '#B8860B' },
  CHECK: { icon: 'eye-outline', color: '#2F8F5B' },
  HEALTH: { icon: 'medkit-outline', color: '#C0392B' },
  SECURE: { icon: 'lock-closed-outline', color: '#3D4451' },
};

const deviceTz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};
const shift = (hhmm: string, min: number) => {
  const t = (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + min + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/** Suggested alarms on the Reminders screen. */
export function SmartRoutine() {
  const qc = useQueryClient();
  const tz = useMemo(deviceTz, []);
  const q = useQuery({ queryKey: ['routine', tz], queryFn: () => alertsApi.routine({ tz }), staleTime: 10 * 60_000 });
  const [times, setTimes] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(true);

  const done = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ['routine'] }), qc.invalidateQueries({ queryKey: ['reminders'] })]);
    syncAlarms().catch(() => {});
  };
  const accept = useMutation({
    mutationFn: (items: RoutineSuggestion[]) =>
      alertsApi.acceptRoutine(
        q.data!.timezone,
        items.map((s) => ({ key: s.key, title: s.title, message: s.message, time: times[s.key] || s.time, repeatDays: s.repeatDays })),
      ),
    onSuccess: done,
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });
  const off = useMutation({
    mutationFn: (reminderId: number) => alertsApi.deleteReminder(reminderId),
    onSuccess: done,
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });

  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return null;
  const plan = q.data;
  if (!plan.items.length && !plan.extra.length) return null;
  const notOn = plan.items.filter((s) => !s.reminderId);
  const outdated = plan.items.filter((s) => s.reminderId && s.outdated);

  return (
    <Section title="Smart daily routine">
      <Card tone="lime">
        <PressableScale onPress={() => setOpen((v) => !v)} scaleTo={0.99}>
          <View style={styles.rowBetween}>
            <View style={[styles.rowCenter, { flex: 1 }]}>
              <Icon name="sparkles" size={18} />
              <Text style={[type.h2, { marginLeft: spacing.sm, flexShrink: 1 }]}>Alarms planned for your farm</Text>
            </View>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} />
          </View>
        </PressableScale>
        <Text style={[type.small, { color: colors.text, marginTop: spacing.sm }]}>{plan.summary}</Text>
        <View style={[styles.row, { marginTop: spacing.sm, flexWrap: 'wrap', gap: 6 }]}>
          <Badge light text={plan.ai.used ? 'AI expert + your guides' : 'Weather & herd rules'} />
          {plan.location ? <Badge light text={`📍 ${plan.location}`} /> : <Badge light color={colors.danger} text="Set farm location for sunrise times" />}
          {plan.sources.length ? <Badge light text={`📘 ${plan.sources[0].title}`} /> : null}
        </View>
        {open && (notOn.length > 1 || outdated.length) ? (
          <View style={[styles.row, { marginTop: spacing.md }]}>
            {notOn.length > 1 ? <Button small icon="alarm-outline" title={`Turn on all ${notOn.length}`} loading={accept.isPending} onPress={() => accept.mutate(notOn)} /> : null}
            {outdated.length ? <Button small variant="outline" icon="refresh" title={`Update ${outdated.length} time${outdated.length > 1 ? 's' : ''}`} onPress={() => accept.mutate(outdated)} /> : null}
          </View>
        ) : null}
      </Card>

      {open
        ? plan.items.map((s, i) => {
            const c = CAT[s.category] || CAT.CHECK;
            const time = times[s.key] || s.time;
            const on = !!s.reminderId;
            return (
              <Animated.View key={s.key} entering={FadeInDown.delay(i * 40)} layout={LinearTransition.springify()}>
                <Card tone={on ? 'white' : i % 2 ? 'sky' : 'peach'} style={{ paddingVertical: spacing.md }}>
                  <View style={[styles.row, { alignItems: 'flex-start' }]}>
                    <View style={{ alignItems: 'center', width: 74 }}>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: colors.ink }}>{on && !times[s.key] ? s.currentTime : time}</Text>
                      {!on || s.outdated ? (
                        <View style={[styles.row, { marginTop: 4, gap: 6 }]}>
                          <PressableScale onPress={() => setTimes((t) => ({ ...t, [s.key]: shift(time, -15) }))} accessibilityLabel="15 minutes earlier">
                            <Icon name="remove-circle-outline" size={22} />
                          </PressableScale>
                          <PressableScale onPress={() => setTimes((t) => ({ ...t, [s.key]: shift(time, 15) }))} accessibilityLabel="15 minutes later">
                            <Icon name="add-circle-outline" size={22} />
                          </PressableScale>
                        </View>
                      ) : null}
                      <Text style={type.tiny}>{s.repeatDays === 7 ? 'weekly' : 'daily'}</Text>
                    </View>
                    <View style={{ flex: 1, marginLeft: spacing.sm }}>
                      <View style={styles.rowCenter}>
                        <Icon name={c.icon} size={16} color={c.color} />
                        <Text style={[type.body, { fontWeight: '700', marginLeft: 6, flexShrink: 1 }]}>{s.title}</Text>
                      </View>
                      <Text style={[type.small, { color: colors.text, marginTop: 2 }]}>{s.message}</Text>
                      <Text style={[type.tiny, { marginTop: 4 }]}>💡 {s.why}</Text>
                      {on && s.outdated ? (
                        <Text style={[type.tiny, { color: colors.danger, marginTop: 4 }]}>Your alarm is at {s.currentTime}; today's best time is {s.time}.</Text>
                      ) : null}
                      <View style={[styles.row, { marginTop: spacing.sm }]}>
                        {!on ? (
                          <Button small icon="alarm-outline" title={`Ring at ${time}`} loading={accept.isPending && accept.variables?.[0]?.key === s.key} onPress={() => accept.mutate([s])} />
                        ) : (
                          <>
                            <Badge text="✓ Alarm on" color={colors.success} />
                            {s.outdated || times[s.key] ? <Button small variant="outline" title={`Move to ${time}`} onPress={() => accept.mutate([s])} /> : null}
                            <Button small variant="ghost" title="Turn off" onPress={() => off.mutate(s.reminderId!)} />
                          </>
                        )}
                      </View>
                    </View>
                  </View>
                </Card>
              </Animated.View>
            );
          })
        : null}
      {open
        ? plan.extra.map((x) => (
            <Card key={x.reminderId} tone="white">
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={type.body}>{x.time} · {x.title}</Text>
                  <Text style={type.tiny}>No longer suggested for your farm today.</Text>
                </View>
                <Button small variant="ghost" title="Turn off" onPress={() => off.mutate(x.reminderId)} />
              </View>
            </Card>
          ))
        : null}
    </Section>
  );
}

/** Ringtone + alarm style, on the Profile screen. */
export function AlarmSettings() {
  const { user, setUser } = useAuth();
  const sound: AlarmSound = user?.alarmSound || 'farm_bell';
  const mode: AlarmMode = user?.alarmMode || 'ALARM';
  const save = (body: { alarmSound?: AlarmSound; alarmMode?: AlarmMode }) =>
    authApi.updateMe(body).then(setUser).catch((e) => Alert.alert('Error', errorMessage(e)));

  return (
    <Section title="Alarms & ringtone">
      <Card tone="lavender">
        <Text style={[type.body, { marginBottom: spacing.md }]}>
          Daily routine, reminders and medicine doses ring on this phone with this sound, even offline.
        </Text>
        <Chips
          label="Ringtone"
          options={ALARM_SOUNDS.map((s) => s.key)}
          labels={Object.fromEntries(ALARM_SOUNDS.map((s) => [s.key, s.label]))}
          value={sound}
          onChange={(s) => {
            save({ alarmSound: s });
            testAlarm(s, mode).catch(() => {});
          }}
        />
        <Toggle label="Ring like an alarm until I stop it" icon="alarm-outline" value={mode === 'ALARM'} onChange={(v) => save({ alarmMode: v ? 'ALARM' : 'NOTIFICATION' })} />
        <Text style={[type.tiny, { marginBottom: spacing.md }]}>
          {Platform.OS === 'ios'
            ? 'On iPhone the ringtone plays once (up to 30 seconds). Keep the ring/silent switch on.'
            : 'Alarms loop and wake the screen until you tap Stop or Snooze. Allow "Alarms & reminders" for this app if Android asks.'}
        </Text>
        <View style={styles.row}>
          <Button small icon="play-outline" title="Test ringtone" onPress={() => testAlarm(sound, mode).then(() => Alert.alert('Ringing in 3 seconds', Platform.OS === 'ios' ? 'You can lock the phone to hear it as an alarm.' : 'It shows over the lock screen.')).catch((e) => Alert.alert('Error', errorMessage(e)))} />
          <Button
            small
            variant="outline"
            icon="sync"
            title="Re-sync alarms"
            onPress={async () => {
              try {
                const n = await syncAlarms();
                Alert.alert('Done', `${n} upcoming alarm(s) set on this phone.`);
              } catch (e) {
                Alert.alert('Error', errorMessage(e));
              }
            }}
          />
        </View>
      </Card>
    </Section>
  );
}

