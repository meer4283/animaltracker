/**
 * Design-system components. Visual language: dotted paper background,
 * pastel rounded cards, black pill actions, round icon buttons, and
 * spring-based motion everywhere (Reanimated 4).
 */
import { mediaUri } from '../config';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, LayoutChangeEvent, Platform, Pressable, RefreshControl,
  ScrollView, StyleProp, StyleSheet, Switch, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle,
} from 'react-native';
import Animated, {
  Easing, FadeInDown, interpolateColor, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence,
  withSpring, withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { colors, radius, shadow, spacing, type, Tone, toneStrong } from '../theme';
import { fmtDate, fmtDateTime } from '../utils/format';
import { Icon, IonName, MIcon, SPECIES_ICON } from './Icon';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
export const SPRING = { damping: 16, stiffness: 220, mass: 0.7 };
const toneBg = (tone: Tone) => (tone === 'white' ? colors.card : colors[tone]);

// ------------------------------------------------------------------ background
/** Subtle dotted "paper" grid, as in the reference design. */
export function DotGrid() {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Pattern id="dots" width={22} height={22} patternUnits="userSpaceOnUse">
          <Circle cx={2} cy={2} r={1.1} fill={colors.dot} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#dots)" />
    </Svg>
  );
}

export function Screen({
  children, scroll = true, refreshing, onRefresh, style, padded = true, bottomInset = 120,
}: {
  children: React.ReactNode; scroll?: boolean; refreshing?: boolean; onRefresh?: () => void;
  style?: StyleProp<ViewStyle>; padded?: boolean; bottomInset?: number;
}) {
  const insets = useSafeAreaInsets();
  const pad = padded ? { padding: 20, paddingTop: insets.top + 8 } : { paddingTop: insets.top };
  if (!scroll) {
    return (
      <KeyboardSafe style={[styles.screen, pad, style]}>
        <DotGrid />
        {children}
      </KeyboardSafe>
    );
  }
  // iOS: the scroll view moves the focused field above the keyboard itself.
  // Android runs edge-to-edge (the window no longer resizes), so pad instead.
  const Wrap = Platform.OS === 'ios' ? View : KeyboardSafe;
  return (
    <Wrap style={styles.screen}>
      <DotGrid />
      <ScrollView
        contentContainerStyle={[pad, { paddingBottom: bottomInset + insets.bottom }, style]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.ink} /> : undefined}
      >
        {children}
      </ScrollView>
      {/* Status-bar scrim so content doesn't run under the clock */}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.bg, opacity: 0.94 }} />
    </Wrap>
  );
}

/**
 * Keeps inputs above the keyboard on both platforms. Use it around any screen
 * that has a text field and isn't a <Screen> (which already does this).
 * "padding" on Android too: with edge-to-edge the window doesn't resize.
 */
export function KeyboardSafe({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <KeyboardAvoidingView style={[{ flex: 1 }, style]} behavior="padding">
      {children}
    </KeyboardAvoidingView>
  );
}

// ------------------------------------------------------------------ motion helpers
/** Staggered entrance: wrap list items / sections. */
export function FadeIn({ children, index = 0, style }: { children: React.ReactNode; index?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 12) * 60).springify().damping(18).stiffness(160)} style={style}>
      {children}
    </Animated.View>
  );
}

/** Pressable that springs down on touch. */
export function PressableScale({
  children, onPress, style, disabled, scaleTo = 0.96, onLongPress, accessibilityLabel,
}: {
  children: React.ReactNode; onPress?: () => void; onLongPress?: () => void; style?: StyleProp<ViewStyle>;
  disabled?: boolean; scaleTo?: number; accessibilityLabel?: string;
}) {
  const s = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <AnimatedPressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      onPressIn={() => (s.value = withSpring(scaleTo, SPRING))}
      onPressOut={() => (s.value = withSpring(1, SPRING))}
      style={[a, style]}
    >
      {children}
    </AnimatedPressable>
  );
}

// ------------------------------------------------------------------ typography
/**
 * Mixed-weight headline: "Start **Automating** in Minutes".
 * Segments wrapped in ** are bold, the rest light.
 */
export function RichTitle({ text, size = 30, style, center }: { text: string; size?: number; style?: StyleProp<TextStyle>; center?: boolean }) {
  const parts = text.split('**');
  return (
    <Text style={[{ fontSize: size, lineHeight: size * 1.12, letterSpacing: -size * 0.025, color: colors.text }, center && { textAlign: 'center' }, style]}>
      {parts.map((p, i) => (
        <Text key={i} style={{ fontWeight: i % 2 ? '700' : '300' }}>{p}</Text>
      ))}
    </Text>
  );
}

/** Body copy with **bold** emphasis. */
export function RichText({ text, style }: { text: string; style?: StyleProp<TextStyle> }) {
  return (
    <Text style={[type.body, style]}>
      {text.split('**').map((p, i) => (
        <Text key={i} style={i % 2 ? { fontWeight: '700' } : undefined}>{p}</Text>
      ))}
    </Text>
  );
}

/** Counts up to a value (JS-driven; cheap for a few numbers on screen). */
export function AnimatedNumber({ value, style, decimals = 0, duration = 900 }: { value: number; style?: StyleProp<TextStyle>; decimals?: number; duration?: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = Date.now();
    const from = 0;
    const tick = () => {
      const t = Math.min(1, (Date.now() - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(from + (value - from) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <Text style={style}>{shown.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</Text>;
}

// ------------------------------------------------------------------ surfaces
export function Card({
  children, style, onPress, tone = 'white', index,
}: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; tone?: Tone; index?: number }) {
  const body = <View style={[styles.card, { backgroundColor: toneBg(tone) }, tone === 'white' && styles.cardBorder, style]}>{children}</View>;
  const content = onPress ? <PressableScale onPress={onPress} scaleTo={0.98}>{body}</PressableScale> : body;
  return index != null ? <FadeIn index={index}>{content}</FadeIn> : content;
}

// ------------------------------------------------------------------ buttons
export function Button({
  title, onPress, variant = 'primary', loading, disabled, small, style, icon, iconRight,
}: {
  title: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline';
  loading?: boolean; disabled?: boolean; small?: boolean; style?: StyleProp<ViewStyle>; icon?: IonName; iconRight?: IonName;
}) {
  const bg = { primary: colors.ink, secondary: colors.soft, danger: colors.danger, ghost: 'transparent', outline: colors.card }[variant];
  const fg = variant === 'primary' || variant === 'danger' ? colors.white : colors.ink;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || loading}
      style={[
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: bg, opacity: disabled ? 0.45 : 1 },
        variant === 'outline' && { borderWidth: 1, borderColor: colors.border },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.rowCenter}>
          {icon ? <Icon name={icon} size={small ? 15 : 18} color={fg} style={{ marginRight: 6 }} /> : null}
          <Text style={[styles.buttonText, small && { fontSize: 13 }, { color: fg }]}>{title}</Text>
          {iconRight ? <Icon name={iconRight} size={small ? 14 : 16} color={fg} style={{ marginLeft: 6 }} /> : null}
        </View>
      )}
    </PressableScale>
  );
}

/** Round icon button: dark (filled black), outline (white ring) or soft. */
export function IconButton({
  icon, onPress, variant = 'outline', size = 48, badge, accessibilityLabel,
}: { icon: IonName; onPress?: () => void; variant?: 'dark' | 'outline' | 'soft'; size?: number; badge?: number; accessibilityLabel?: string }) {
  const bg = { dark: colors.ink, outline: colors.card, soft: colors.soft }[variant];
  return (
    <PressableScale onPress={onPress} scaleTo={0.9}>
      <View
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={{
          width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center',
          borderWidth: variant === 'outline' ? 1 : 0, borderColor: colors.border,
        }}
      >
        <Icon name={icon} size={size * 0.42} color={variant === 'dark' ? colors.white : colors.ink} />
        {badge ? (
          <View style={styles.badgeDot}>
            <Text style={{ color: colors.white, fontSize: 10, fontWeight: '700' }}>{badge > 9 ? '9+' : badge}</Text>
          </View>
        ) : null}
      </View>
    </PressableScale>
  );
}

/** Stack-screen header: dark round back button, optional title and actions. */
export function BackBar({ onBack, title, right }: { onBack: () => void; title?: string; right?: React.ReactNode }) {
  return (
    <View style={[styles.rowBetween, { marginBottom: spacing.lg, gap: spacing.md }]}>
      <IconButton icon="chevron-back" variant="dark" onPress={onBack} accessibilityLabel="Back" />
      {title ? <Text style={[type.h3, { flex: 1, textAlign: 'center' }]} numberOfLines={1}>{title}</Text> : <View style={{ flex: 1 }} />}
      <View style={[styles.rowCenter, { gap: spacing.sm, minWidth: 48, justifyContent: 'flex-end' }]}>{right}</View>
    </View>
  );
}

/** Top bar: dark round menu/back button on the left, actions on the right. */
export function TopBar({ left, right }: { left?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={[styles.rowBetween, { marginBottom: spacing.xl }]}>
      <View>{left}</View>
      <View style={[styles.rowCenter, { gap: spacing.sm }]}>{right}</View>
    </View>
  );
}

// ------------------------------------------------------------------ segmented pills
/**
 * Pill tabs with a sliding black indicator ("All 1273 | Public 873 | Private 742").
 */
export function SegmentTabs<T extends string>({
  options, value, onChange, labels, counts, style, scrollable = true,
}: {
  options: readonly T[]; value: T; onChange: (v: T) => void; labels?: Partial<Record<T, string>>;
  counts?: Partial<Record<T, number>>; style?: StyleProp<ViewStyle>; scrollable?: boolean;
}) {
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const current = layouts[value];
  useEffect(() => {
    if (!current) return;
    x.value = withSpring(current.x, SPRING);
    w.value = withSpring(current.width, SPRING);
  }, [current, x, w]);
  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], width: w.value }));

  const content = (
    <View style={[styles.segWrap]}>
      <Animated.View style={[styles.segIndicator, indicator]} />
      {options.map((o) => {
        const active = o === value;
        return (
          <Pressable
            key={o}
            onPress={() => onChange(o)}
            onLayout={(e: LayoutChangeEvent) => {
              const { x: lx, width } = e.nativeEvent.layout;
              setLayouts((l) => (l[o]?.x === lx && l[o]?.width === width ? l : { ...l, [o]: { x: lx, width } }));
            }}
            style={styles.segItem}
          >
            <Text style={[styles.segText, active && { color: colors.white, fontWeight: '600' }]}>
              {labels?.[o] ?? titleish(o)}
              {counts?.[o] != null ? <Text style={{ color: active ? '#BDBDBD' : colors.faint }}>{`  ${counts[o]}`}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
  return scrollable ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={style} contentContainerStyle={{ paddingRight: 4 }}>
      {content}
    </ScrollView>
  ) : (
    <View style={style}>{content}</View>
  );
}
const titleish = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

/** Multi-option chips for forms (single select). */
export function Chips<T extends string>({
  label, options, value, onChange, labels,
}: { label?: string; options: readonly T[]; value: T | null | undefined; onChange: (v: T) => void; labels?: Partial<Record<T, string>> }) {
  return (
    <View style={{ marginBottom: spacing.lg }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.chipsWrap}>
        {options.map((o) => (
          <Chip key={o} active={o === value} label={labels?.[o] ?? titleish(o)} onPress={() => onChange(o)} />
        ))}
      </View>
    </View>
  );
}

function Chip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const p = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    p.value = withTiming(active ? 1 : 0, { duration: 220 });
  }, [active, p]);
  const a = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(p.value, [0, 1], [colors.card, colors.ink]),
    borderColor: interpolateColor(p.value, [0, 1], [colors.border, colors.ink]),
  }));
  return (
    <PressableScale onPress={onPress} scaleTo={0.92}>
      <Animated.View style={[styles.chip, a]}>
        <Text style={[styles.chipText, active && { color: colors.white, fontWeight: '600' }]}>{label}</Text>
      </Animated.View>
    </PressableScale>
  );
}

// ------------------------------------------------------------------ data display
/** Small black pill: "72% Used". */
export function Badge({ text, color, light }: { text: string; color?: string; light?: boolean }) {
  const bg = light ? `${color || colors.ink}1F` : color || colors.ink;
  const fg = light ? color || colors.ink : colors.white;
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{text}</Text>
    </View>
  );
}

/** Round icon "seal" like the reference's dashed "Used 1066" stamp. */
export function Stamp({ top, bottom }: { top: string; bottom: string }) {
  return (
    <View style={styles.stamp}>
      <Text style={{ fontSize: 9, color: colors.muted }}>{top}</Text>
      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.ink }}>{bottom}</Text>
    </View>
  );
}

/**
 * Segmented meter: N rounded blocks, filled ones in the tone colour, empty ones
 * dashed outlines. Blocks pop in one after another.
 */
export function SegmentMeter({ value, max, segments = 8, tone = 'lavender', height = 44 }: { value: number; max: number; segments?: number; tone?: Tone; height?: number }) {
  const filled = max > 0 ? Math.round((Math.min(value, max) / max) * segments) : 0;
  return (
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {Array.from({ length: segments }, (_, i) => (
        <MeterBlock key={i} index={i} on={i < filled} color={toneStrong[tone]} height={height} />
      ))}
    </View>
  );
}

function MeterBlock({ index, on, color, height }: { index: number; on: boolean; color: string; height: number }) {
  const s = useSharedValue(0);
  useEffect(() => {
    s.value = withDelay(index * 70, withSpring(1, { damping: 12, stiffness: 180 }));
  }, [index, s]);
  const a = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.3 + s.value * 0.7 }], opacity: s.value }));
  return (
    <Animated.View
      style={[
        { flex: 1, height, borderRadius: 12 },
        on ? { backgroundColor: color } : { borderWidth: 1.2, borderStyle: 'dashed', borderColor: '#C9C9C4' },
        a,
      ]}
    />
  );
}

/** Metric card from the reference: icon circle, title, % pill, big number, meter. */
export function MetricCard({
  icon, title, value, suffix, pill, tone, meter, onPress, index,
}: {
  icon: IonName; title: string; value: number; suffix?: string; pill?: string; tone: Tone;
  meter?: { value: number; max: number }; onPress?: () => void; index?: number;
}) {
  return (
    <Card tone={tone} onPress={onPress} index={index}>
      <View style={styles.rowBetween}>
        <View style={styles.rowCenter}>
          <View style={styles.iconCircle}>
            <Icon name={icon} size={18} />
          </View>
          <Text style={[type.h3, { marginLeft: spacing.md }]}>{title}</Text>
        </View>
        {pill ? <Badge text={pill} /> : null}
      </View>
      <View style={[styles.row, { alignItems: 'flex-end', marginTop: spacing.lg, marginBottom: spacing.lg }]}>
        <AnimatedNumber value={value} style={type.number} />
        {suffix ? <Text style={[type.small, { marginLeft: 6, marginBottom: 8 }]}>{suffix}</Text> : null}
      </View>
      {meter ? <SegmentMeter value={meter.value} max={meter.max} tone={tone} /> : null}
    </Card>
  );
}

/** Recommended tile: icon in a soft circle above a bold label. */
export function Tile({ icon, label, tone = 'pink', onPress, index }: { icon: IonName; label: string; tone?: Tone; onPress?: () => void; index?: number }) {
  return (
    <FadeIn index={index} style={{ flex: 1 }}>
      <PressableScale onPress={onPress} style={styles.tile}>
        <View style={[styles.tileIcon, { backgroundColor: toneBg(tone) }]}>
          <Icon name={icon} size={20} />
        </View>
        <Text style={[type.h3, { fontSize: 15 }]}>{label}</Text>
      </PressableScale>
    </FadeIn>
  );
}

export function Stat({ label, value, hint, tone = 'white' }: { label: string; value: string; hint?: string; tone?: Tone }) {
  return (
    <View style={[styles.stat, { backgroundColor: toneBg(tone) }, tone === 'white' && styles.cardBorder]}>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={type.small}>{label}</Text>
      {hint ? <Text style={type.tiny}>{hint}</Text> : null}
    </View>
  );
}

export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <View style={{ marginTop: spacing.xl }}>
      <View style={[styles.rowBetween, { marginBottom: spacing.md }]}>
        <Text style={type.h2}>{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

export function Empty({ text, icon = 'leaf-outline', action }: { text: string; icon?: IonName; action?: React.ReactNode }) {
  return (
    <FadeIn>
      <View style={{ alignItems: 'center', padding: spacing.xl }}>
        <View style={[styles.tileIcon, { backgroundColor: colors.soft, width: 56, height: 56, borderRadius: 28 }]}>
          <Icon name={icon} size={24} color={colors.muted} />
        </View>
        <Text style={[type.small, { textAlign: 'center', marginBottom: spacing.md }]}>{text}</Text>
        {action}
      </View>
    </FadeIn>
  );
}

// ------------------------------------------------------------------ loading
function SkeletonBlock({ height, style }: { height: number; style?: StyleProp<ViewStyle> }) {
  const o = useSharedValue(0.45);
  useEffect(() => {
    o.value = withRepeat(withSequence(withTiming(1, { duration: 700 }), withTiming(0.45, { duration: 700 })), -1);
  }, [o]);
  const a = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ height, borderRadius: radius.lg, backgroundColor: '#E8E8E3', marginBottom: spacing.md }, a, style]} />;
}

/** Shimmering skeleton instead of a spinner. */
export function Loading() {
  return (
    <View style={[styles.screen, { padding: 20 }]}>
      <DotGrid />
      <SkeletonBlock height={36} style={{ width: '60%' }} />
      <SkeletonBlock height={20} style={{ width: '40%', marginBottom: spacing.xl }} />
      <SkeletonBlock height={170} />
      <SkeletonBlock height={170} />
      <SkeletonBlock height={90} />
    </View>
  );
}

export function ErrorView({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={[styles.screen, { padding: spacing.xl, alignItems: 'center', justifyContent: 'center' }]}>
      <DotGrid />
      <View style={[styles.tileIcon, { backgroundColor: colors.dangerSoft, width: 64, height: 64, borderRadius: 32 }]}>
        <Icon name="cloud-offline-outline" size={28} color={colors.danger} />
      </View>
      <Text style={[type.body, { textAlign: 'center', marginBottom: spacing.lg }]}>{message}</Text>
      {onRetry ? <Button title="Try again" icon="refresh" onPress={onRetry} /> : null}
    </View>
  );
}

/** Three bouncing dots ("typing…"). */
export function TypingDots() {
  return (
    <View style={[styles.rowCenter, { gap: 5, paddingVertical: 6 }]}>
      {[0, 1, 2].map((i) => <Dot key={i} delay={i * 150} />)}
    </View>
  );
}
function Dot({ delay }: { delay: number }) {
  const y = useSharedValue(0);
  useEffect(() => {
    y.value = withDelay(delay, withRepeat(withSequence(withTiming(-5, { duration: 280, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: 280 })), -1));
  }, [delay, y]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted }, a]} />;
}

// ------------------------------------------------------------------ inputs
export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  const f = useSharedValue(0);
  const a = useAnimatedStyle(() => ({
    borderColor: error ? colors.danger : interpolateColor(f.value, [0, 1], [colors.soft, colors.ink]),
    backgroundColor: interpolateColor(f.value, [0, 1], [colors.soft, colors.card]),
  }));
  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={styles.label}>{label}</Text>
      <Animated.View style={[styles.inputWrap, a]}>
        <TextInput
          placeholderTextColor={colors.faint}
          {...props}
          onFocus={(e) => {
            f.value = withTiming(1, { duration: 180 });
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            f.value = withTiming(0, { duration: 180 });
            props.onBlur?.(e);
          }}
          style={[styles.input, props.multiline && { minHeight: 90, textAlignVertical: 'top' }, props.style]}
        />
      </Animated.View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export function DateField({
  label, value, onChange, mode = 'date', optional,
}: { label: string; value: Date | null; onChange: (d: Date | null) => void; mode?: 'date' | 'datetime'; optional?: boolean }) {
  const [iosOpen, setIosOpen] = useState(false);
  const open = () => {
    const current = value || new Date();
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
        onChange: (e, d) => {
          if (e.type !== 'set' || !d) return;
          if (mode === 'datetime') {
            DateTimePickerAndroid.open({ value: d, mode: 'time', onChange: (e2, t) => e2.type === 'set' && t && onChange(t) });
          } else onChange(d);
        },
      });
    } else setIosOpen((o) => !o);
  };
  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.rowCenter, { gap: spacing.sm }]}>
        <PressableScale onPress={open} scaleTo={0.98} style={[styles.inputWrap, styles.rowCenter, { flex: 1, paddingHorizontal: spacing.lg, minHeight: 52 }]}>
          <Icon name={mode === 'datetime' ? 'time-outline' : 'calendar-outline'} size={18} color={colors.muted} />
          <Text style={{ color: value ? colors.text : colors.faint, fontSize: 15, marginLeft: spacing.sm }}>
            {value ? (mode === 'datetime' ? fmtDateTime(value.toISOString()) : fmtDate(value.toISOString())) : 'Select…'}
          </Text>
        </PressableScale>
        {optional && value ? <IconButton icon="close" size={40} variant="soft" onPress={() => onChange(null)} /> : null}
      </View>
      {iosOpen && Platform.OS === 'ios' ? (
        <Animated.View entering={FadeInDown.springify()}>
          <DateTimePicker value={value || new Date()} mode={mode} display="inline" accentColor={colors.ink} onChange={(_e, d) => d && onChange(d)} />
        </Animated.View>
      ) : null}
    </View>
  );
}

export function Toggle({ label, value, onChange, icon }: { label: string; value: boolean; onChange: (v: boolean) => void; icon?: IonName }) {
  return (
    <View style={[styles.rowBetween, styles.toggle]}>
      {/* flex: 1 lets a long label wrap instead of pushing the switch off the card */}
      <View style={[styles.rowCenter, { flex: 1, marginRight: spacing.md }]}>
        {icon ? <Icon name={icon} size={18} style={{ marginRight: spacing.sm }} /> : null}
        <Text style={[type.body, { flexShrink: 1 }]}>{label}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.ink, false: colors.border }} accessibilityLabel={label} />
    </View>
  );
}

// ------------------------------------------------------------------ avatars
export function AnimalAvatar({ url, species, size = 48, tone = 'lavender' }: { url?: string | null; species: string; size?: number; tone?: Tone }) {
  if (url) return <Image source={{ uri: mediaUri(url) }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.border, borderWidth: 2, borderColor: colors.white }} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border }}>
      <MIcon name={SPECIES_ICON[species] || 'paw'} size={size * 0.5} color={tone === 'white' ? colors.ink : colors.ink} />
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { borderRadius: radius.xl, padding: 20, marginBottom: spacing.md },
  cardBorder: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, ...shadow },
  button: { height: 54, paddingHorizontal: 26, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  buttonSmall: { height: 40, paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 8, marginLeft: 4 },
  inputWrap: { borderRadius: radius.md, borderWidth: 1.2, borderColor: colors.soft, backgroundColor: colors.soft },
  input: { paddingHorizontal: spacing.lg, paddingVertical: Platform.OS === 'ios' ? 15 : 11, fontSize: 15, color: colors.text, minHeight: 52 },
  error: { color: colors.danger, fontSize: 12, marginTop: 4, marginLeft: 4 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: radius.pill, borderWidth: 1 },
  chipText: { fontSize: 13, color: colors.text },
  segWrap: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.pill, padding: 4, borderWidth: 1, borderColor: colors.border },
  segIndicator: { position: 'absolute', top: 4, bottom: 4, left: 0, borderRadius: radius.pill, backgroundColor: colors.ink },
  segItem: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: radius.pill },
  segText: { fontSize: 14, color: colors.text },
  badge: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, alignSelf: 'flex-start' },
  badgeText: { fontSize: 11, fontWeight: '700' },
  badgeDot: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.bg },
  stamp: { width: 52, height: 52, borderRadius: 26, borderWidth: 1.2, borderStyle: 'dashed', borderColor: colors.faint, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.5)' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rowCenter: { flexDirection: 'row', alignItems: 'center' },
  iconCircle: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  tile: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, alignItems: 'center', gap: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  tileIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  stat: { flex: 1, borderRadius: radius.lg, padding: spacing.lg },
  statValue: { fontSize: 22, fontWeight: '700', color: colors.text, letterSpacing: -0.5 },
  toggle: { backgroundColor: colors.card, borderRadius: radius.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, marginBottom: spacing.lg, borderWidth: 1, borderColor: colors.border },
});
