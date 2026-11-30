import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pressable, Text, TextInput, TextInputProps, View } from 'react-native';
import Animated, {
  FadeIn as RFadeIn, FadeInDown, LinearTransition, ZoomIn, interpolateColor, useAnimatedStyle, useSharedValue,
  withRepeat, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { colors, radius, spacing, type, toneStrong, Tone } from '../theme';
import { passwordRules, passwordScore, STRENGTH_LABEL } from '../utils/validation';
import { Icon, IonName } from './Icon';
import { PressableScale, SPRING, styles } from './UI';

// ------------------------------------------------------------------ OTP
export type OtpHandle = { shake: () => void; clear: () => void; focus: () => void };

function OtpCell({ char, active, error, index }: { char?: string; active: boolean; error: boolean; index: number }) {
  const f = useSharedValue(active ? 1 : 0);
  const caret = useSharedValue(1);
  useEffect(() => {
    f.value = withTiming(active ? 1 : 0, { duration: 160 });
    caret.value = active ? withRepeat(withSequence(withTiming(0, { duration: 450 }), withTiming(1, { duration: 450 })), -1) : 0;
  }, [active, f, caret]);
  const box = useAnimatedStyle(() => ({
    borderColor: error ? colors.danger : interpolateColor(f.value, [0, 1], [char ? colors.ink : colors.soft, colors.ink]),
    backgroundColor: char ? colors.card : interpolateColor(f.value, [0, 1], [colors.soft, colors.card]),
    transform: [{ scale: 1 + f.value * 0.06 }],
  }));
  const caretA = useAnimatedStyle(() => ({ opacity: caret.value }));
  return (
    <Animated.View entering={FadeInDown.delay(index * 45).springify()} style={[{ flex: 1, aspectRatio: 0.86, maxWidth: 58, borderRadius: radius.md, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' }, box]}>
      {char ? (
        <Animated.Text entering={ZoomIn.springify().damping(12)} style={{ fontSize: 26, fontWeight: '700', color: colors.ink }}>
          {char}
        </Animated.Text>
      ) : active ? (
        <Animated.View style={[{ width: 2, height: 26, borderRadius: 1, backgroundColor: colors.ink }, caretA]} />
      ) : null}
    </Animated.View>
  );
}

/** 6 animated boxes over one hidden input (keeps paste + SMS/email autofill). */
export const OtpInput = forwardRef<OtpHandle, { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; error?: boolean; length?: number; autoFocus?: boolean }>(
  ({ value, onChange, onComplete, error = false, length = 6, autoFocus = true }, ref) => {
    const input = useRef<React.ComponentRef<typeof TextInput>>(null);
    const [focused, setFocused] = useState(false);
    const x = useSharedValue(0);
    useImperativeHandle(ref, () => ({
      shake: () => {
        x.value = withSequence(
          withTiming(-10, { duration: 50 }), withTiming(10, { duration: 50 }), withTiming(-8, { duration: 50 }),
          withTiming(8, { duration: 50 }), withTiming(0, { duration: 50 }),
        );
      },
      clear: () => onChange(''),
      focus: () => input.current?.focus(),
    }));
    const shakeA = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
    return (
      <Pressable onPress={() => input.current?.focus()}>
        <Animated.View style={[{ flexDirection: 'row', gap: 10, justifyContent: 'center' }, shakeA]}>
          {Array.from({ length }, (_, i) => (
            <OtpCell key={i} index={i} char={value[i]} active={focused && (i === value.length || (i === length - 1 && value.length === length))} error={error} />
          ))}
        </Animated.View>
        <TextInput
          ref={input}
          value={value}
          onChangeText={(t) => {
            const digits = t.replace(/\D/g, '').slice(0, length);
            onChange(digits);
            if (digits.length === length) onComplete?.(digits);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          autoFocus={autoFocus}
          maxLength={length}
          caretHidden
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
          accessibilityLabel="Verification code"
        />
      </Pressable>
    );
  },
);

/** "Resend code in 42s" → "Resend code" link. */
export function ResendTimer({ seconds, onResend, loading }: { seconds: number; onResend: () => void; loading?: boolean }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => setLeft(seconds), [seconds]);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <View style={{ alignItems: 'center', marginTop: spacing.xl }}>
      {left > 0 ? (
        <Text style={type.small}>
          Resend code in <Text style={{ color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{left}s</Text>
        </Text>
      ) : (
        <PressableScale onPress={onResend} disabled={loading} style={[styles.rowCenter, { paddingVertical: 6, paddingHorizontal: 12 }]}>
          <Icon name="refresh" size={15} />
          <Text style={[type.small, { color: colors.ink, fontWeight: '700', marginLeft: 6 }]}>{loading ? 'Sending…' : 'Resend code'}</Text>
        </PressableScale>
      )}
    </View>
  );
}

// ------------------------------------------------------------------ password
export function PasswordField({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  const [show, setShow] = useState(false);
  const f = useSharedValue(0);
  const a = useAnimatedStyle(() => ({
    borderColor: error ? colors.danger : interpolateColor(f.value, [0, 1], [colors.soft, colors.ink]),
    backgroundColor: interpolateColor(f.value, [0, 1], [colors.soft, colors.card]),
  }));
  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={styles.label}>{label}</Text>
      <Animated.View style={[styles.inputWrap, styles.rowCenter, a]}>
        <TextInput
          placeholderTextColor={colors.faint}
          autoCapitalize="none"
          autoCorrect={false}
          {...props}
          secureTextEntry={!show}
          onFocus={(e) => {
            f.value = withTiming(1, { duration: 180 });
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            f.value = withTiming(0, { duration: 180 });
            props.onBlur?.(e);
          }}
          style={[styles.input, { flex: 1 }]}
        />
        <Pressable onPress={() => setShow((s) => !s)} hitSlop={10} style={{ paddingHorizontal: spacing.lg }} accessibilityLabel={show ? 'Hide password' : 'Show password'}>
          <Icon name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
        </Pressable>
      </Animated.View>
      {error ? <Animated.Text entering={RFadeIn} style={styles.error}>{error}</Animated.Text> : null}
    </View>
  );
}

const STRENGTH_COLOR = [colors.soft, colors.danger, colors.warning, colors.limeStrong, colors.success];
const STRENGTH_TEXT = [colors.muted, colors.danger, colors.warning, '#5E7F1E', colors.success];

function MeterBar({ on, color, i }: { on: boolean; color: string; i: number }) {
  const v = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    v.value = withSpring(on ? 1 : 0, SPRING);
  }, [on, v]);
  const a = useAnimatedStyle(() => ({ transform: [{ scaleX: 0.25 + v.value * 0.75 }], opacity: 0.3 + v.value * 0.7 }));
  return (
    <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.soft, overflow: 'hidden' }}>
      <Animated.View style={[{ flex: 1, borderRadius: 3, backgroundColor: on ? color : colors.soft, transformOrigin: i === 0 ? 'left' : 'center' }, a]} />
    </View>
  );
}

/** Live strength meter + rule checklist shown under a new-password field. */
export function PasswordStrength({ password, email }: { password: string; email?: string }) {
  if (!password) return null;
  const score = passwordScore(password, email);
  const rules = passwordRules(password, email);
  return (
    <Animated.View entering={FadeInDown.springify()} layout={LinearTransition.springify()} style={{ marginTop: -spacing.sm, marginBottom: spacing.lg }}>
      <View style={[styles.rowCenter, { gap: 6 }]}>
        {[1, 2, 3, 4].map((n, i) => <MeterBar key={n} i={i} on={score >= n} color={STRENGTH_COLOR[score]} />)}
        <Text style={[type.tiny, { width: 54, textAlign: 'right', color: STRENGTH_TEXT[score], fontWeight: '700' }]}>{STRENGTH_LABEL[score]}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm }}>
        {rules.map((r) => (
          <Animated.View key={r.key} layout={LinearTransition.springify()} style={[styles.rowCenter, { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: r.ok ? colors.successSoft : colors.soft }]}>
            <Icon name={r.ok ? 'checkmark-circle' : 'ellipse-outline'} size={13} color={r.ok ? colors.success : colors.muted} />
            <Text style={[type.tiny, { marginLeft: 4, color: r.ok ? colors.success : colors.muted }]}>{r.label}</Text>
          </Animated.View>
        ))}
      </View>
    </Animated.View>
  );
}

// ------------------------------------------------------------------ roles
export type RoleKey = 'VIEWER' | 'EDITOR' | 'MANAGER';
export const ROLE_INFO: Record<RoleKey | 'OWNER', { label: string; icon: IonName; tone: Tone; blurb: string }> = {
  VIEWER: { label: 'Viewer', icon: 'eye-outline', tone: 'sky', blurb: 'Sees animals, records and reports' },
  EDITOR: { label: 'Editor', icon: 'create-outline', tone: 'lime', blurb: 'Adds weights, health, doses and photos' },
  MANAGER: { label: 'Manager', icon: 'shield-checkmark-outline', tone: 'peach', blurb: 'Also adds and deletes animals' },
  OWNER: { label: 'Owner', icon: 'key-outline', tone: 'lavender', blurb: 'Full access and manages the team' },
};
const CAPS: { key: string; label: string; min: RoleKey }[] = [
  { key: 'view', label: 'View herd', min: 'VIEWER' },
  { key: 'edit', label: 'Add & edit records', min: 'EDITOR' },
  { key: 'manage', label: 'Add & delete animals', min: 'MANAGER' },
];
const RANK: Record<RoleKey, number> = { VIEWER: 0, EDITOR: 1, MANAGER: 2 };

function RoleCard({ role, selected, onPress, index }: { role: RoleKey; selected: boolean; onPress: () => void; index: number }) {
  const info = ROLE_INFO[role];
  const s = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    s.value = withSpring(selected ? 1 : 0, SPRING);
  }, [selected, s]);
  const a = useAnimatedStyle(() => ({
    borderColor: interpolateColor(s.value, [0, 1], [colors.border, colors.ink]),
    transform: [{ scale: 0.97 + s.value * 0.03 }],
  }));
  return (
    <Animated.View entering={FadeInDown.delay(index * 70).springify()}>
      <PressableScale onPress={onPress} scaleTo={0.97}>
        <Animated.View style={[{ borderRadius: radius.lg, borderWidth: 1.5, padding: spacing.lg, marginBottom: spacing.md, backgroundColor: colors.card }, a]}>
          <View style={styles.rowBetween}>
            <View style={[styles.rowCenter, { flex: 1 }]}>
              <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: toneStrong[info.tone] }}>
                <Icon name={info.icon} size={20} />
              </View>
              <View style={{ marginLeft: spacing.md, flex: 1 }}>
                <Text style={type.h3}>{info.label}</Text>
                <Text style={type.tiny}>{info.blurb}</Text>
              </View>
            </View>
            <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: selected ? colors.ink : colors.border, backgroundColor: selected ? colors.ink : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {selected ? <Animated.View entering={ZoomIn.springify()}><Icon name="checkmark" size={15} color={colors.white} /></Animated.View> : null}
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.md }}>
            {CAPS.map((c) => {
              const ok = RANK[role] >= RANK[c.min];
              return (
                <View key={c.key} style={[styles.rowCenter, { paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: ok ? colors.soft : 'transparent' }]}>
                  <Icon name={ok ? 'checkmark' : 'close'} size={12} color={ok ? colors.ink : colors.faint} />
                  <Text style={[type.tiny, { marginLeft: 3, color: ok ? colors.ink : colors.faint, textDecorationLine: ok ? 'none' : 'line-through' }]}>{c.label}</Text>
                </View>
              );
            })}
          </View>
        </Animated.View>
      </PressableScale>
    </Animated.View>
  );
}

export function RolePicker({ value, onChange }: { value: RoleKey; onChange: (r: RoleKey) => void }) {
  return (
    <View>
      {(['VIEWER', 'EDITOR', 'MANAGER'] as RoleKey[]).map((r, i) => (
        <RoleCard key={r} role={r} index={i} selected={value === r} onPress={() => onChange(r)} />
      ))}
    </View>
  );
}

export function RoleBadge({ role }: { role: RoleKey | 'OWNER' }) {
  const info = ROLE_INFO[role];
  return (
    <View style={[styles.rowCenter, { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: toneStrong[info.tone] }]}>
      <Icon name={info.icon} size={12} />
      <Text style={[type.tiny, { marginLeft: 4, color: colors.ink, fontWeight: '700' }]}>{info.label}</Text>
    </View>
  );
}
