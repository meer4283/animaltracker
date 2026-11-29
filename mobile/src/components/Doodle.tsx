import React, { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Ellipse, Path } from 'react-native-svg';
import { colors } from '../theme';
import { MIcon, MdiName } from './Icon';

/**
 * Hand-drawn style illustration: a sketchy double-outlined blob holding an icon,
 * with orbiting satellite icons, a loopy squiggle and "spark" dashes.
 * Everything floats gently.
 */
export default function Doodle({ main, satellites, fill, size = 220 }: { main: MdiName; satellites: MdiName[]; fill: string; size?: number }) {
  const float = useSharedValue(0);
  const spin = useSharedValue(0);
  const spark = useSharedValue(0);
  useEffect(() => {
    float.value = withRepeat(withSequence(withTiming(-10, { duration: 1600, easing: Easing.inOut(Easing.sin) }), withTiming(0, { duration: 1600, easing: Easing.inOut(Easing.sin) })), -1);
    spin.value = withRepeat(withTiming(1, { duration: 9000, easing: Easing.linear }), -1);
    spark.value = withRepeat(withSequence(withTiming(1, { duration: 700 }), withDelay(400, withTiming(0, { duration: 700 }))), -1);
  }, [float, spin, spark]);

  const body = useAnimatedStyle(() => ({ transform: [{ translateY: float.value }, { rotate: `${-4 + float.value * 0.4}deg` }] }));
  const orbit = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));
  const counter = useAnimatedStyle(() => ({ transform: [{ rotate: `${-spin.value * 360}deg` }] }));
  const sparks = useAnimatedStyle(() => ({ opacity: 0.35 + spark.value * 0.65, transform: [{ scale: 0.9 + spark.value * 0.15 }] }));

  const c = size / 2;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {/* loopy squiggle */}
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Path
          d={`M ${size * 0.08} ${size * 0.78} q ${size * 0.06} -${size * 0.12} ${size * 0.12} -${size * 0.02} t ${size * 0.08} -${size * 0.06} t ${size * 0.1} 0`}
          stroke={colors.ink}
          strokeWidth={3}
          fill="none"
          strokeLinecap="round"
        />
        <Path
          d={`M ${size * 0.86} ${size * 0.18} c ${size * 0.06} ${size * 0.02} ${size * 0.08} ${size * 0.1} ${size * 0.02} ${size * 0.14} c -${size * 0.05} ${size * 0.03} -${size * 0.09} -${size * 0.04} -${size * 0.03} -${size * 0.07}`}
          stroke={colors.ink}
          strokeWidth={3}
          fill="none"
          strokeLinecap="round"
        />
      </Svg>

      {/* sparks */}
      <Animated.View style={[{ position: 'absolute', top: size * 0.02, left: c - 30 }, sparks]}>
        <Svg width={60} height={30}>
          {[-30, 0, 30].map((deg, i) => (
            <Path key={i} d={`M ${30 + deg * 0.6} 28 L ${30 + deg * 0.9} 8`} stroke={colors.ink} strokeWidth={3} strokeLinecap="round" />
          ))}
        </Svg>
      </Animated.View>

      {/* main blob */}
      <Animated.View style={body}>
        <Svg width={size * 0.62} height={size * 0.62} style={{ position: 'absolute' }}>
          <Ellipse cx={size * 0.31} cy={size * 0.32} rx={size * 0.28} ry={size * 0.27} fill={fill} stroke={colors.ink} strokeWidth={3.5} />
          <Ellipse cx={size * 0.32} cy={size * 0.31} rx={size * 0.29} ry={size * 0.28} fill="none" stroke={colors.ink} strokeWidth={1.5} opacity={0.6} />
        </Svg>
        <View style={{ width: size * 0.62, height: size * 0.62, alignItems: 'center', justifyContent: 'center' }}>
          <MIcon name={main} size={size * 0.32} color={colors.ink} />
        </View>
      </Animated.View>

      {/* orbiting satellites */}
      <Animated.View style={[{ position: 'absolute', width: size, height: size }, orbit]}>
        {satellites.map((s, i) => {
          const angle = (i / satellites.length) * Math.PI * 2 - Math.PI / 4;
          const r = size * 0.44;
          return (
            <Animated.View
              key={s}
              style={[
                {
                  position: 'absolute',
                  left: c + Math.cos(angle) * r - 22,
                  top: c + Math.sin(angle) * r - 22,
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: i % 2 ? colors.ink : colors.white,
                  borderWidth: 2.5,
                  borderColor: colors.ink,
                  alignItems: 'center',
                  justifyContent: 'center',
                },
                counter,
              ]}
            >
              <MIcon name={s} size={22} color={i % 2 ? colors.white : colors.ink} />
            </Animated.View>
          );
        })}
      </Animated.View>
    </View>
  );
}
