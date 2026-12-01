import React, { useEffect } from 'react';
import { Text, View, Image } from 'react-native';
import { mediaUri } from '../config';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import type { ExpenseCategory, InventoryItem, ItemCategory } from '../api/types';
import { colors, radius, spacing, type, Tone } from '../theme';
import { fmtMoney, fmtNum } from '../utils/money';
import { Icon, MdiName, MIcon } from './Icon';
import { Card, PressableScale, SPRING, styles } from './UI';

export const ITEM_CATS: { key: ItemCategory; label: string; icon: MdiName; tone: Tone; units: string[] }[] = [
  { key: 'FEED', label: 'Feed', icon: 'barley', tone: 'lime', units: ['kg', 'g', 'ton'] },
  { key: 'MEDICINE', label: 'Medicine', icon: 'pill', tone: 'lavender', units: ['ml', 'L', 'tablet', 'g', 'dose'] },
  { key: 'DEWORMER', label: 'Dewormer', icon: 'bottle-tonic-plus-outline', tone: 'sky', units: ['ml', 'L', 'tablet', 'g', 'bolus'] },
  { key: 'VACCINE', label: 'Vaccine', icon: 'needle', tone: 'pink', units: ['dose', 'ml'] },
  { key: 'SUPPLEMENT', label: 'Supplement', icon: 'shaker-outline', tone: 'mint', units: ['kg', 'g', 'L', 'ml'] },
  { key: 'FUEL', label: 'Fuel', icon: 'gas-station-outline', tone: 'peach', units: ['L'] },
  { key: 'EQUIPMENT', label: 'Equipment', icon: 'tools', tone: 'white', units: ['piece', 'set'] },
  { key: 'BEDDING', label: 'Bedding', icon: 'layers-outline', tone: 'blush', units: ['kg', 'bale', 'bag'] },
  { key: 'CLEANING', label: 'Cleaning', icon: 'spray-bottle', tone: 'sky', units: ['L', 'ml', 'kg', 'piece'] },
  { key: 'HOUSEHOLD', label: 'Household', icon: 'home-outline', tone: 'blush', units: ['kg', 'L', 'piece', 'pack'] },
  { key: 'OTHER', label: 'Other', icon: 'package-variant-closed', tone: 'white', units: ['piece', 'kg', 'L', 'ml'] },
];
export const ITEM_CAT = Object.fromEntries(ITEM_CATS.map((c) => [c.key, c])) as Record<ItemCategory, (typeof ITEM_CATS)[number]>;

export const EXPENSE_CATS: { key: ExpenseCategory; label: string; icon: MdiName; color: string }[] = [
  { key: 'FEED', label: 'Feed', icon: 'barley', color: '#B9DB6C' },
  { key: 'MEDICINE', label: 'Medicine', icon: 'pill', color: '#A8B3F4' },
  { key: 'VET', label: 'Vet', icon: 'stethoscope', color: '#F3A9BE' },
  { key: 'FUEL', label: 'Fuel', icon: 'gas-station-outline', color: '#F6B98E' },
  { key: 'LABOR', label: 'Labour', icon: 'account-hard-hat-outline', color: '#9DC3CF' },
  { key: 'UTILITIES', label: 'Utilities', icon: 'lightning-bolt-outline', color: '#EAD37A' },
  { key: 'EQUIPMENT', label: 'Equipment', icon: 'tools', color: '#C9B8E8' },
  { key: 'SUPPLIES', label: 'Supplies', icon: 'package-variant-closed', color: '#D6CBB8' },
  { key: 'TRANSPORT', label: 'Transport', icon: 'truck-outline', color: '#A9D8C0' },
  { key: 'MAINTENANCE', label: 'Repairs', icon: 'hammer-wrench', color: '#E3B7A0' },
  { key: 'ANIMAL_PURCHASE', label: 'Animals', icon: 'cow', color: '#F2C9A0' },
  { key: 'HOUSEHOLD', label: 'Household', icon: 'home-outline', color: '#F4C6D7' },
  { key: 'OTHER', label: 'Other', icon: 'dots-horizontal-circle-outline', color: '#CFCFC9' },
];
export const SCOPE_LABEL = { FARM: 'Farm', HOUSE: 'House' } as const;

export const EXPENSE_CAT = Object.fromEntries(EXPENSE_CATS.map((c) => [c.key, c])) as Record<ExpenseCategory, (typeof EXPENSE_CATS)[number]>;

/** Stock gauge: fill relative to a "full" level (pack size x 2 or 3x the alert level). */
export function StockBar({ item, delay = 0 }: { item: InventoryItem; delay?: number }) {
  const full = Math.max(item.quantity, (item.lowStockThreshold ?? 0) * 3, (item.packSize ?? 0) * 2, 1);
  const pct = Math.max(0, Math.min(1, item.quantity / full));
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withDelay(delay, withSpring(pct, SPRING));
  }, [pct, v, delay]);
  const a = useAnimatedStyle(() => ({ width: `${v.value * 100}%` }));
  const color = item.isOut ? colors.danger : item.isLow ? colors.warning : colors.ink;
  const mark = item.lowStockThreshold != null ? Math.min(1, item.lowStockThreshold / full) : null;
  return (
    <View style={{ height: 8, borderRadius: 4, backgroundColor: 'rgba(20,20,20,0.08)', overflow: 'hidden', marginTop: spacing.sm }}>
      <Animated.View style={[{ height: 8, borderRadius: 4, backgroundColor: color }, a]} />
      {mark != null ? <View style={{ position: 'absolute', left: `${mark * 100}%`, top: 0, bottom: 0, width: 2, backgroundColor: colors.danger, opacity: 0.5 }} /> : null}
    </View>
  );
}

export function ItemCard({ item, currency, onPress, index }: { item: InventoryItem; currency: string; onPress: () => void; index: number }) {
  const cat = ITEM_CAT[item.category];
  return (
    <Card index={index} tone={item.isOut ? 'pink' : item.isLow ? 'peach' : cat.tone} onPress={onPress} style={{ paddingVertical: 16 }}>
      <View style={styles.row}>
        {item.photoUrl ? (
          <Image source={{ uri: mediaUri(item.photoUrl) }} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.border }} />
        ) : (
          <View style={styles.iconCircle}><MIcon name={cat.icon} size={20} /></View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={type.h3} numberOfLines={1}>{item.name}</Text>
          <Text style={[type.tiny, { color: colors.text }]} numberOfLines={1}>
            {fmtMoney(item.stockValue, currency)} in stock{item.daysLeft != null ? ` · lasts ~${item.daysLeft} days` : ''}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[type.h3, { fontVariant: ['tabular-nums'] }]}>{fmtNum(item.quantity)} <Text style={type.small}>{item.unit}</Text></Text>
          {item.packs != null && item.packLabel ? <Text style={type.tiny}>{fmtNum(item.packs, 1)} {item.packLabel}{item.packs === 1 ? '' : 's'}</Text> : null}
        </View>
      </View>
      <StockBar item={item} delay={index * 60} />
      {item.isOut || item.isLow || item.isExpiring ? (
        <View style={[styles.rowCenter, { gap: 6, marginTop: spacing.sm }]}>
          {item.isOut ? <Flag text="Out of stock" color={colors.danger} /> : item.isLow ? <Flag text="Low stock" color={colors.warning} /> : null}
          {item.isExpiring ? <Flag text={item.expiresInDays! < 0 ? 'Expired' : `Expires in ${item.expiresInDays} d`} color={colors.danger} icon="time-outline" /> : null}
        </View>
      ) : null}
    </Card>
  );
}

export function Flag({ text, color, icon = 'alert-circle' }: { text: string; color: string; icon?: React.ComponentProps<typeof Icon>['name'] }) {
  return (
    <View style={[styles.rowCenter, { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.white }]}>
      <Icon name={icon} size={12} color={color} />
      <Text style={[type.tiny, { marginLeft: 4, color, fontWeight: '700' }]}>{text}</Text>
    </View>
  );
}

/** Horizontal share bar for one spending category. */
export function CategoryRow({ category, amount, max, currency, index, onPress }: { category: ExpenseCategory; amount: number; max: number; currency: string; index: number; onPress?: () => void }) {
  const c = EXPENSE_CAT[category];
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withDelay(index * 70, withSpring(max ? amount / max : 0, SPRING));
  }, [amount, max, v, index]);
  const a = useAnimatedStyle(() => ({ width: `${Math.max(2, v.value * 100)}%` }));
  return (
    <PressableScale onPress={onPress} scaleTo={0.98} style={{ marginBottom: spacing.md }}>
      <View style={styles.rowBetween}>
        <View style={styles.rowCenter}>
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.color, alignItems: 'center', justifyContent: 'center' }}>
            <MIcon name={c.icon} size={16} />
          </View>
          <Text style={[type.body, { marginLeft: spacing.sm }]}>{c.label}</Text>
        </View>
        <Text style={[type.body, { fontWeight: '700', fontVariant: ['tabular-nums'] }]}>{fmtMoney(amount, currency)}</Text>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.soft, marginTop: 6, overflow: 'hidden' }}>
        <Animated.View style={[{ height: 8, borderRadius: 4, backgroundColor: c.color }, a]} />
      </View>
    </PressableScale>
  );
}
