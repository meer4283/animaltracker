import React, { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { colors } from '../theme';
import { Icon, IonName } from './Icon';
import type { StressLevel } from '../api/types';

const SUN = '#F2A93B';
const RAIN = '#5B8DEF';

function useLoop(duration: number, delay = 0) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withDelay(delay, withRepeat(withTiming(1, { duration, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(v);
  }, [v, duration, delay]);
  return v;
}

function Drop({ size, x, delay, flake }: { size: number; x: number; delay: number; flake?: boolean }) {
  const t = useLoop(flake ? 2200 : 900, delay);
  const a = useAnimatedStyle(() => ({
    opacity: t.value < 0.1 ? t.value * 10 : 1 - t.value,
    transform: [{ translateY: t.value * size * 0.45 }, { translateX: flake ? Math.sin(t.value * 6.28) * 3 : -t.value * 3 }],
  }));
  return (
    <Animated.View style={[{ position: 'absolute', left: x, top: size * 0.55 }, a]}>
      {flake ? (
        <Icon name="snow" size={size * 0.18} color="#8FB8E8" />
      ) : (
        <View style={{ width: Math.max(2, size * 0.05), height: size * 0.16, borderRadius: 2, backgroundColor: RAIN }} />
      )}
    </Animated.View>
  );
}

/** Animated weather glyph: spinning sun, drifting clouds, falling rain/snow, lightning flash. */
export function WeatherIcon({ icon, size = 56 }: { icon: string; size?: number }) {
  const spin = useLoop(14000);
  const drift = useSharedValue(0);
  const flash = useSharedValue(1);
  useEffect(() => {
    drift.value = withRepeat(withSequence(withTiming(1, { duration: 2200 }), withTiming(-1, { duration: 2200 })), -1, true);
    if (icon === 'thunderstorm') {
      flash.value = withRepeat(withSequence(withTiming(1, { duration: 1800 }), withTiming(0.2, { duration: 60 }), withTiming(1, { duration: 60 }), withTiming(0.3, { duration: 60 }), withTiming(1, { duration: 120 })), -1);
    }
    return () => {
      cancelAnimation(drift);
      cancelAnimation(flash);
    };
  }, [icon, drift, flash]);

  const sunA = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }, { scale: 1 + Math.sin(spin.value * 6.28 * 4) * 0.04 }] }));
  const cloudA = useAnimatedStyle(() => ({ transform: [{ translateX: drift.value * size * 0.06 }] }));
  const flashA = useAnimatedStyle(() => ({ opacity: flash.value }));
  const glowA = useAnimatedStyle(() => ({ opacity: 0.25 + Math.abs(drift.value) * 0.25, transform: [{ scale: 1 + Math.abs(drift.value) * 0.15 }] }));

  const box = { width: size, height: size, alignItems: 'center' as const, justifyContent: 'center' as const };

  if (icon === 'sunny') {
    return (
      <View style={box}>
        <Animated.View style={sunA}><Icon name="sunny" size={size} color={SUN} /></Animated.View>
      </View>
    );
  }
  if (icon === 'moon') {
    return (
      <View style={box}>
        <Animated.View style={[{ position: 'absolute', width: size * 0.8, height: size * 0.8, borderRadius: size, backgroundColor: '#E8E4FF' }, glowA]} />
        <Icon name="moon" size={size * 0.75} color="#6E62D9" />
      </View>
    );
  }
  if (icon === 'partly-sunny' || icon === 'cloudy-night') {
    return (
      <View style={box}>
        <Animated.View style={[{ position: 'absolute', top: 0, right: 0 }, icon === 'partly-sunny' ? sunA : glowA]}>
          <Icon name={icon === 'partly-sunny' ? 'sunny' : 'moon'} size={size * 0.6} color={icon === 'partly-sunny' ? SUN : '#6E62D9'} />
        </Animated.View>
        <Animated.View style={[{ position: 'absolute', bottom: size * 0.05, left: 0 }, cloudA]}>
          <Icon name="cloud" size={size * 0.78} color="#B9C3D3" />
        </Animated.View>
      </View>
    );
  }
  if (icon === 'rainy' || icon === 'snow') {
    const flake = icon === 'snow';
    return (
      <View style={box}>
        <Animated.View style={[{ position: 'absolute', top: 0 }, cloudA]}><Icon name="cloud" size={size * 0.8} color="#9AA8BD" /></Animated.View>
        {[0.28, 0.48, 0.68].map((x, i) => <Drop key={x} size={size} x={size * x} delay={i * (flake ? 600 : 260)} flake={flake} />)}
      </View>
    );
  }
  if (icon === 'thunderstorm') {
    return (
      <View style={box}>
        <Animated.View style={flashA}><Icon name="thunderstorm" size={size} color="#6C6F93" /></Animated.View>
      </View>
    );
  }
  return (
    <View style={box}>
      <Animated.View style={cloudA}><Icon name="cloudy" size={size} color="#9AA8BD" /></Animated.View>
    </View>
  );
}

// ------------------------------------------------------------------ stress levels
export const LEVEL: Record<StressLevel, { label: string; color: string; bg: string }> = {
  NONE: { label: 'Comfortable', color: colors.success, bg: colors.successSoft },
  MILD: { label: 'Mild', color: '#B7791F', bg: '#FCF1D9' },
  MODERATE: { label: 'Moderate', color: '#D46A1F', bg: '#FDE6D3' },
  SEVERE: { label: 'Severe', color: colors.danger, bg: colors.dangerSoft },
  EMERGENCY: { label: 'Dangerous', color: '#A1221B', bg: '#F8D2CF' },
};

export const KIND_ICON: Record<string, IonName> = { HEAT: 'thermometer-outline', COLD: 'snow-outline', RAIN: 'rainy-outline', WIND: 'flag-outline', GOOD: 'leaf-outline' };

/** THI scale with an animated marker: 50 (cool) → 95 (danger). */
export function ThiGauge({ value }: { value: number | null }) {
  const pos = useSharedValue(0);
  const pct = value == null ? 0 : Math.min(1, Math.max(0, (value - 50) / 45));
  useEffect(() => {
    pos.value = withTiming(pct, { duration: 1100, easing: Easing.out(Easing.cubic) });
  }, [pct, pos]);
  const marker = useAnimatedStyle(() => ({ left: `${pos.value * 100}%` }));
  const bands = [
    { to: 72, c: '#BFE3C8' },
    { to: 78, c: '#F8E3A8' },
    { to: 84, c: '#F7C08F' },
    { to: 90, c: '#F29A8E' },
    { to: 95, c: '#E2665C' },
  ];
  let from = 50;
  return (
    <View style={{ marginTop: 6 }}>
      <View style={{ flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden' }}>
        {bands.map((b) => {
          const w = b.to - from;
          from = b.to;
          return <View key={b.to} style={{ flex: w, backgroundColor: b.c }} />;
        })}
      </View>
      {value != null ? (
        <Animated.View style={[{ position: 'absolute', top: -4, marginLeft: -9, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.ink, borderWidth: 3, borderColor: colors.white }, marker]} />
      ) : null}
    </View>
  );
}
