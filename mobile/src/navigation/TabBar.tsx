import React, { useEffect, useState } from 'react';
import { LayoutChangeEvent, Pressable, Text, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, IonName } from '../components/Icon';
import { SPRING } from '../components/UI';
import { colors } from '../theme';

const ICONS: Record<string, [IonName, IonName]> = {
  Dashboard: ['home', 'home-outline'],
  Animals: ['paw', 'paw-outline'],
  Assistant: ['sparkles', 'sparkles-outline'],
  Alerts: ['notifications', 'notifications-outline'],
  Profile: ['person', 'person-outline'],
};
const LABELS: Record<string, string> = { Dashboard: 'Home', Animals: 'Animals', Assistant: 'AI Vet', Alerts: 'Alerts', Profile: 'Profile' };

/**
 * Floating black pill tab bar. A white "lens" slides under the active tab and
 * stretches to fit its label; inactive tabs show only their icon.
 */
export default function TabBar({ state, navigation, descriptors }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const [layouts, setLayouts] = useState<{ x: number; width: number }[]>([]);
  const x = useSharedValue(0);
  const w = useSharedValue(0);

  useEffect(() => {
    const l = layouts[state.index];
    if (!l) return;
    x.value = withSpring(l.x, SPRING);
    w.value = withSpring(l.width, SPRING);
  }, [state.index, layouts, x, w]);

  const lens = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], width: w.value }));

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 8, alignItems: 'center' }}>
      <View
        style={{
          flexDirection: 'row', backgroundColor: colors.ink, borderRadius: 999, padding: 6,
          shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: 10,
        }}
      >
        <Animated.View style={[{ position: 'absolute', top: 6, bottom: 6, left: 0, borderRadius: 999, backgroundColor: colors.white }, lens]} />
        {state.routes.map((route, i) => {
          const focused = state.index === i;
          const badge = descriptors[route.key].options.tabBarBadge;
          return (
            <TabItem
              key={route.key}
              name={route.name}
              focused={focused}
              badge={typeof badge === 'number' ? badge : undefined}
              onLayout={(e) => {
                const { x: lx, width } = e.nativeEvent.layout;
                setLayouts((prev) => {
                  if (prev[i]?.x === lx && prev[i]?.width === width) return prev;
                  const next = [...prev];
                  next[i] = { x: lx, width };
                  return next;
                });
              }}
              onPress={() => {
                const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

function TabItem({ name, focused, badge, onPress, onLayout }: { name: string; focused: boolean; badge?: number; onPress: () => void; onLayout: (e: LayoutChangeEvent) => void }) {
  const label = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    label.value = withTiming(focused ? 1 : 0, { duration: 220 });
  }, [focused, label]);
  const labelStyle = useAnimatedStyle(() => ({ opacity: label.value, maxWidth: label.value * 80, marginLeft: label.value * 6 }));
  const [on, off] = ICONS[name] || ['ellipse', 'ellipse-outline'];
  return (
    <Pressable onPress={onPress} onLayout={onLayout} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={LABELS[name]}
      style={{ flexDirection: 'row', alignItems: 'center', height: 50, paddingHorizontal: 16, borderRadius: 999 }}>
      <View>
        <Icon name={focused ? on : off} size={21} color={focused ? colors.ink : '#A3A3A0'} />
        {badge ? <View style={{ position: 'absolute', top: -2, right: -4, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.danger, borderWidth: 1.5, borderColor: focused ? colors.white : colors.ink }} /> : null}
      </View>
      <Animated.View style={[{ overflow: 'hidden' }, labelStyle]}>
        <Text numberOfLines={1} style={{ color: colors.ink, fontWeight: '700', fontSize: 13 }}>{LABELS[name]}</Text>
      </Animated.View>
    </Pressable>
  );
}
