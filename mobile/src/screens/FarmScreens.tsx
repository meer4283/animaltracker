import React, { useMemo, useState } from 'react';
import { Alert, Image, Linking, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition, ZoomIn } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { animalsApi, farmApi, teamApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { Animal, CostScope, Expense, ExpenseCategory, FarmPerson, ItemCategory } from '../api/types';
import type { UploadFile } from '../api/endpoints';
import { MediaViewer, askForMedia, isPdf, openReceipt, type ViewerItem } from '../components/Media';
import { getApiUrl, mediaUri } from '../config';
import { RegularPayments } from './RecurringScreens';
import { useAuth } from '../auth/AuthContext';
import {
  AnimalAvatar, AnimatedNumber, BackBar, Button, Card, Chips, DateField, Empty, ErrorView, FadeIn, Field, IconButton, Loading,
  PressableScale, RichTitle, Screen, Section, SegmentTabs, Toggle, TopBar, styles,
} from '../components/UI';
import StackedBarChart from '../components/StackedBarChart';
import { CategoryRow, EXPENSE_CAT, EXPENSE_CATS, Flag, ITEM_CAT, ITEM_CATS, ItemCard, StockBar } from '../components/Farm';
import { Icon, MIcon } from '../components/Icon';
import { colors, radius, spacing, type } from '../theme';
import { fmtDate, relative } from '../utils/format';
import { fmtMoney, fmtNum, fmtStock } from '../utils/money';
import { apiErrorDetails } from '../utils/validation';
import type { RootStackParamList, ScreenProps } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;
const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')));
const monthLabel = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });

function useInvalidateFarm() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['farm'] });
    qc.invalidateQueries({ queryKey: ['animal'] });
    qc.invalidateQueries({ queryKey: ['notifications'] });
  };
}

/** Own farm + farms shared with me where I can at least view. */
export function useHerds() {
  const { user } = useAuth();
  const team = useQuery({ queryKey: ['team'], queryFn: teamApi.overview, staleTime: 60_000 });
  return [
    { ownerId: user!.id, name: user?.farmName || 'My farm', canEdit: true },
    ...(team.data?.farms.map((f) => ({ ownerId: f.owner.id, name: f.owner.farmName || `${f.owner.name}'s farm`, canEdit: f.permissions.includes('edit') })) || []),
  ];
}

// ================================================================== Farm tab
/** Owner + team members of a farm (who can have paid for something). */
function usePeople(ownerId: number) {
  return useQuery({ queryKey: ['farm', 'people', ownerId], queryFn: () => farmApi.people(ownerId), staleTime: 60_000 });
}

function PayerPicker({ ownerId, value, onChange }: { ownerId: number; value: number | null; onChange: (id: number) => void }) {
  const people = usePeople(ownerId).data || [];
  if (people.length < 2) return null; // nothing to choose on a one-person farm
  return (
    <Chips
      label="Paid by"
      options={people.map((p) => String(p.id))}
      labels={Object.fromEntries(people.map((p: FarmPerson) => [String(p.id), p.name]))}
      value={String(value ?? '')}
      onChange={(v) => onChange(Number(v))}
    />
  );
}

const ymLabel = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Excel export of one month: open the file, or email it to me. */
function exportMonth(ym: string, ownerId: number) {
  const open = async () => {
    try {
      const { url } = await farmApi.exportLink(ym, ownerId);
      // The link is built from the server's public URL; use the address this app talks to.
      const i = url.indexOf('/exports/');
      await Linking.openURL(i >= 0 ? `${getApiUrl()}${url.slice(i)}` : url);
    } catch (e) {
      Alert.alert('Export failed', errorMessage(e));
    }
  };
  const email = async () => {
    try {
      const r = await farmApi.exportEmail(ym, ownerId);
      Alert.alert('On its way', `The Excel file for ${ymLabel(ym)} was sent to ${r.sentTo}.`);
    } catch (e) {
      Alert.alert('Could not email', errorMessage(e));
    }
  };
  Alert.alert(`Export ${ymLabel(ym)}`, 'Excel file with every expense, totals by category and by who paid, and stock used.', [
    { text: 'Open / share Excel', onPress: open },
    { text: 'Email it to me', onPress: email },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

const VIEWS = ['OVERVIEW', 'STOCK', 'EXPENSES'] as const;
const PERIODS = ['month', 'quarter', 'year'] as const;

export function FarmScreen() {
  const nav = useNavigation<Nav>();
  const herds = useHerds();
  const [ownerId, setOwnerId] = useState<number>(herds[0].ownerId);
  const herd = herds.find((h) => h.ownerId === ownerId) || herds[0];
  const [view, setView] = useState<(typeof VIEWS)[number]>('OVERVIEW');

  return (
    <Screen>
      <TopBar
        left={<IconButton icon="wallet" variant="dark" />}
        right={
          herd.canEdit ? (
            <>
              <Button small variant="outline" icon="remove-circle-outline" title="Use" onPress={() => nav.navigate('UseItem', { ownerId })} style={{ height: 48 }} />
              <Button small icon="add" title="Expense" onPress={() => nav.navigate('ExpenseForm', { ownerId })} style={{ height: 48 }} />
            </>
          ) : undefined
        }
      />
      <FadeIn>
        <RichTitle text={'Farm **costs**\n& **stock**'} size={34} />
      </FadeIn>
      {herds.length > 1 ? (
        <FadeIn index={1} style={{ marginTop: spacing.lg }}>
          <Chips options={herds.map((h) => String(h.ownerId))} labels={Object.fromEntries(herds.map((h) => [String(h.ownerId), h.name]))} value={String(ownerId)} onChange={(v) => setOwnerId(Number(v))} />
        </FadeIn>
      ) : null}
      <FadeIn index={2} style={{ marginTop: spacing.lg, marginBottom: spacing.lg }}>
        <SegmentTabs options={VIEWS} value={view} onChange={setView} labels={{ OVERVIEW: 'Overview', STOCK: 'Stock', EXPENSES: 'Expenses' }} />
      </FadeIn>
      {view === 'OVERVIEW' ? <Overview ownerId={ownerId} canEdit={herd.canEdit} onSeeStock={() => setView('STOCK')} /> : null}
      {view === 'STOCK' ? <StockList ownerId={ownerId} canEdit={herd.canEdit} /> : null}
      {view === 'EXPENSES' ? <ExpenseList ownerId={ownerId} canEdit={herd.canEdit} /> : null}
    </Screen>
  );
}

function Overview({ ownerId, canEdit, onSeeStock }: { ownerId: number; canEdit: boolean; onSeeStock: () => void }) {
  const nav = useNavigation<Nav>();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('month');
  const q = useQuery({ queryKey: ['farm', 'summary', ownerId, period], queryFn: () => farmApi.summary(period, ownerId) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const s = q.data;
  const cur = s.currency;

  // Stacked monthly chart: top 3 categories over 6 months + "other".
  const months = s.monthly.slice(-6);
  const totals = new Map<ExpenseCategory, number>();
  months.forEach((m) => Object.entries(m.byCategory).forEach(([k, v]) => totals.set(k as ExpenseCategory, (totals.get(k as ExpenseCategory) || 0) + (v || 0))));
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
  const chart = months.map((m) => {
    const topVals = top.map((k) => m.byCategory[k] || 0);
    const other = Math.max(0, m.total - topVals.reduce((a, b) => a + b, 0));
    return { label: monthLabel(m.month), values: [...topVals, other], tooltip: fmtMoney(m.total, cur, { compact: true }) };
  });
  const maxCat = Math.max(1, ...s.byCategory.map((c) => c.amount));
  const up = (s.totals.changePct ?? 0) > 0;

  return (
    <View>
      <Card tone="lavender" index={0}>
        <View style={styles.rowBetween}>
          <Text style={[type.small, { color: colors.text }]}>Spent this {period}</Text>
          {s.totals.changePct != null ? (
            <View style={[styles.rowCenter, { backgroundColor: colors.white, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }]}>
              <Icon name={up ? 'trending-up' : 'trending-down'} size={13} color={up ? colors.danger : colors.success} />
              <Text style={[type.tiny, { marginLeft: 4, fontWeight: '700', color: up ? colors.danger : colors.success }]}>{Math.abs(s.totals.changePct)}% vs last</Text>
            </View>
          ) : null}
        </View>
        <View style={[styles.rowCenter, { marginTop: 6 }]}>
          <Text style={[type.h1, { marginRight: 4 }]}>{fmtMoney(0, cur).replace(/[\d.,\s]/g, '') || cur}</Text>
          <AnimatedNumber value={Math.round(s.totals.spent)} style={type.number} />
        </View>
        <View style={{ marginTop: spacing.md }}>
          <Chips options={PERIODS} value={period} onChange={setPeriod} labels={{ month: 'Month', quarter: 'Quarter', year: 'Year' }} />
        </View>
        <View style={[styles.row, { marginTop: -spacing.sm }]}>
          {[
            { label: 'Stock value', value: fmtMoney(s.totals.stockValue, cur), icon: 'warehouse' as const },
            { label: 'Used on farm', value: fmtMoney(s.totals.usageCost, cur), icon: 'cow' as const },
          ].map((m) => (
            <View key={m.label} style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 18, padding: 12 }}>
              <MIcon name={m.icon} size={18} />
              <Text style={[type.h3, { marginTop: 4 }]}>{m.value}</Text>
              <Text style={type.tiny}>{m.label}</Text>
            </View>
          ))}
        </View>
      </Card>

      {s.totals.house > 0 ? (
        <FadeIn index={1}>
          <Card>
            <Text style={[type.small, { marginBottom: spacing.sm }]}>Farm and house this {period}</Text>
            {[
              { label: 'Farm / animals', value: s.totals.farm, color: '#B9DB6C' },
              { label: 'House', value: s.totals.house, color: '#F4C6D7' },
            ].map((p) => (
              <View key={p.label} style={{ marginBottom: 8 }}>
                <View style={styles.rowBetween}>
                  <Text style={type.body}>{p.label}</Text>
                  <Text style={[type.h3, { fontVariant: ['tabular-nums'] }]}>{fmtMoney(p.value, cur)}</Text>
                </View>
                <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.soft, overflow: 'hidden', marginTop: 4 }}>
                  <View style={{ height: 8, width: `${Math.round((p.value / Math.max(1, s.totals.spent)) * 100)}%`, backgroundColor: p.color }} />
                </View>
              </View>
            ))}
          </Card>
        </FadeIn>
      ) : null}

      {s.stock.low.length || s.stock.expiring.length ? (
        <FadeIn index={1}>
          <Card tone="peach" onPress={onSeeStock}>
            <View style={styles.rowBetween}>
              <Text style={type.h3}>Needs restocking</Text>
              <Icon name="chevron-forward" size={16} />
            </View>
            {s.stock.low.map((i) => (
              <Text key={i.id} style={[type.small, { color: colors.text, marginTop: 4 }]}>• {i.name}: {i.isOut ? 'out of stock' : `${fmtNum(i.quantity)} ${i.unit} left`}</Text>
            ))}
            {s.stock.expiring.map((i) => (
              <Text key={`e${i.id}`} style={[type.small, { color: colors.danger, marginTop: 4 }]}>• {i.name}: {i.expiresInDays < 0 ? 'expired' : `expires in ${i.expiresInDays} days`}</Text>
            ))}
          </Card>
        </FadeIn>
      ) : null}

      <Section title="Last 6 months">
        <Card>
          <StackedBarChart
            data={chart}
            seriesColors={[...top.map((k) => EXPENSE_CAT[k].color), '#E4E2DC']}
            legend={[...top.map((k) => EXPENSE_CAT[k].label), 'Other']}
            height={130}
          />
        </Card>
      </Section>

      <Section title={`Where the money went`}>
        {s.byCategory.length ? (
          <Card>
            {s.byCategory.map((c, i) => (
              <CategoryRow key={c.category} category={c.category} amount={c.amount} max={maxCat} currency={cur} index={i} />
            ))}
          </Card>
        ) : (
          <Empty icon="wallet-outline" text={`No expenses this ${period}.`} action={canEdit ? <Button small title="Add expense" icon="add" onPress={() => nav.navigate('ExpenseForm', { ownerId })} /> : undefined} />
        )}
      </Section>

      {s.byPayer?.length && (s.byPayer.length > 1 || s.byPayer[0].userId !== null) ? (
        <Section title="Who paid">
          <Card>
            {s.byPayer.map((p, i) => (
              <View key={`${p.userId ?? 'none'}`} style={[styles.rowBetween, { paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }]}>
                <View style={[styles.rowCenter, { flex: 1 }]}>
                  <View style={[styles.iconCircle, { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.soft }]}>
                    <Text style={[type.small, { color: colors.ink, fontWeight: '700' }]}>{p.name.slice(0, 1).toUpperCase()}</Text>
                  </View>
                  <View style={{ marginLeft: spacing.sm, flex: 1 }}>
                    <Text style={type.body} numberOfLines={1}>{p.name}</Text>
                    <Text style={type.tiny}>{p.count} expense{p.count === 1 ? '' : 's'}</Text>
                  </View>
                </View>
                <Text style={[type.h3, { fontVariant: ['tabular-nums'] }]}>{fmtMoney(p.amount, cur)}</Text>
              </View>
            ))}
          </Card>
        </Section>
      ) : null}

      <Button
        variant="outline"
        icon="download-outline"
        title="Export this month to Excel"
        onPress={() => exportMonth(new Date().toISOString().slice(0, 7), ownerId)}
        style={{ marginTop: spacing.md }}
      />

      {s.topItemsUsed.length ? (
        <Section title="Most used items">
          {s.topItemsUsed.map((u, i) => (
            <Card key={u.itemId} index={i} onPress={() => nav.navigate('InventoryItem', { itemId: u.itemId })} style={{ paddingVertical: 14 }}>
              <View style={styles.rowBetween}>
                <Text style={[type.body, { flex: 1 }]} numberOfLines={1}>{u.name}</Text>
                <Text style={[type.small, { marginRight: spacing.md }]}>{fmtNum(u.quantity)} {u.unit}</Text>
                <Text style={[type.body, { fontWeight: '700' }]}>{fmtMoney(u.cost, cur)}</Text>
              </View>
            </Card>
          ))}
        </Section>
      ) : null}

      {s.animalCosts.length ? (
        <Section title="Cost per animal">
          {s.animalCosts.slice(0, 6).map((a, i) => (
            <Card key={a.id} index={i} onPress={() => nav.navigate('AnimalDetail', { animalId: a.id })} style={{ paddingVertical: 14 }}>
              <View style={styles.row}>
                <AnimalAvatar url={a.profilePhotoUrl} species={a.species} size={40} />
                <View style={{ flex: 1 }}>
                  <Text style={type.h3}>{a.name}</Text>
                  <Text style={type.tiny}>Items {fmtMoney(a.items, cur)} · bills {fmtMoney(a.expenses, cur)}</Text>
                </View>
                <Text style={[type.h3, { fontVariant: ['tabular-nums'] }]}>{fmtMoney(a.total, cur)}</Text>
              </View>
            </Card>
          ))}
        </Section>
      ) : null}
    </View>
  );
}

function StockList({ ownerId, canEdit }: { ownerId: number; canEdit: boolean }) {
  const nav = useNavigation<Nav>();
  const [cat, setCat] = useState<ItemCategory | 'ALL'>('ALL');
  const [scope, setScope] = useState<'ALL' | CostScope>('ALL');
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['farm', 'items', ownerId], queryFn: () => farmApi.items({ ownerId }) });
  const items = useMemo(
    () => (list.data?.items || []).filter((i) => (cat === 'ALL' || i.category === cat) && (scope === 'ALL' || i.scope === scope) && (!q.trim() || i.name.toLowerCase().includes(q.trim().toLowerCase()))),
    [list.data, cat, q, scope],
  );
  if (list.isLoading) return <Loading />;
  if (list.error || !list.data) return <ErrorView message={errorMessage(list.error)} onRetry={list.refetch} />;
  const present = ITEM_CATS.filter((c) => list.data.items.some((i) => i.category === c.key));
  return (
    <View>
      <View style={[styles.row, { marginBottom: spacing.md }]}>
        <View style={{ flex: 1, backgroundColor: colors.card, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: colors.border }}>
          <Text style={type.tiny}>Stock value</Text>
          <Text style={type.h2}>{fmtMoney(list.data.totals.value, list.data.currency)}</Text>
        </View>
        <View style={{ flex: 1, backgroundColor: list.data.totals.low ? colors.peach : colors.card, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: colors.border }}>
          <Text style={type.tiny}>Low / expiring</Text>
          <Text style={type.h2}>{list.data.totals.low} / {list.data.totals.expiring}</Text>
        </View>
      </View>
      <Field label="Search stock" value={q} onChangeText={setQ} placeholder="e.g. dewormer, feed, diesel" />
      {list.data.items.some((i) => i.scope === 'HOUSE') ? (
        <Chips options={['ALL', 'FARM', 'HOUSE'] as const} value={scope} onChange={setScope} labels={{ ALL: 'Farm + house', FARM: 'Farm', HOUSE: 'House' }} />
      ) : null}
      {present.length > 1 ? (
        <Chips options={['ALL', ...present.map((c) => c.key)] as (ItemCategory | 'ALL')[]} value={cat} onChange={setCat} labels={{ ALL: 'All', ...Object.fromEntries(present.map((c) => [c.key, c.label])) }} />
      ) : null}
      {items.map((i, idx) => (
        <ItemCard key={i.id} item={i} currency={list.data.currency} index={idx} onPress={() => nav.navigate('InventoryItem', { itemId: i.id })} />
      ))}
      {!items.length ? <Empty icon="cube-outline" text={list.data.items.length ? 'Nothing matches.' : 'No stock yet. Add the feed, medicines and fuel you keep on the farm.'} /> : null}
      {canEdit ? <Button title="Add stock item" icon="add" onPress={() => nav.navigate('ItemForm', { ownerId })} style={{ marginTop: spacing.md }} /> : null}
    </View>
  );
}

function ExpenseList({ ownerId, canEdit }: { ownerId: number; canEdit: boolean }) {
  const nav = useNavigation<Nav>();
  const [cat, setCat] = useState<ExpenseCategory | 'ALL'>('ALL');
  const [payer, setPayer] = useState('ALL');
  const [scope, setScope] = useState<'ALL' | CostScope>('ALL');
  const people = usePeople(ownerId).data || [];
  const [viewer, setViewer] = useState<ViewerItem | null>(null);
  const q = useQuery({
    queryKey: ['farm', 'expenses', ownerId, cat, payer, scope],
    queryFn: () => farmApi.expenses({ ownerId, category: cat === 'ALL' ? undefined : cat, paidById: payer === 'ALL' ? undefined : Number(payer), scope: scope === 'ALL' ? undefined : scope }),
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  // Months in UTC, the same way the server's Excel export cuts them.
  const groups = new Map<string, Expense[]>();
  q.data.items.forEach((e) => {
    const k = e.spentAt.slice(0, 7);
    groups.set(k, [...(groups.get(k) || []), e]);
  });
  let n = 0;
  return (
    <View>
      <RegularPayments ownerId={ownerId} canEdit={canEdit} onPaid={() => q.refetch()} />
      <Chips options={['ALL', 'FARM', 'HOUSE'] as const} value={scope} onChange={setScope} labels={{ ALL: 'Farm + house', FARM: 'Farm', HOUSE: 'House' }} />
      <Chips options={['ALL', ...EXPENSE_CATS.map((c) => c.key)] as (ExpenseCategory | 'ALL')[]} value={cat} onChange={setCat} labels={{ ALL: 'All', ...Object.fromEntries(EXPENSE_CATS.map((c) => [c.key, c.label])) }} />
      {people.length > 1 ? (
        <Chips options={['ALL', ...people.map((p) => String(p.id))]} value={payer} onChange={setPayer} labels={{ ALL: 'Anyone paid', ...Object.fromEntries(people.map((p) => [String(p.id), p.name])) }} />
      ) : null}
      {[...groups.entries()].map(([month, list]) => (
        <View key={month}>
          <View style={[styles.rowBetween, { marginTop: spacing.md, marginBottom: spacing.sm }]}>
            <Text style={type.h3}>{ymLabel(month)}</Text>
            <View style={styles.rowCenter}>
              <Text style={[type.small, { fontWeight: '700', color: colors.ink }]}>{fmtMoney(list.reduce((s, e) => s + e.amount, 0), q.data.currency)}</Text>
              <PressableScale onPress={() => exportMonth(month, ownerId)} accessibilityLabel={`Export ${ymLabel(month)} to Excel`} style={{ marginLeft: spacing.sm, padding: 6, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}>
                <MIcon name="microsoft-excel" size={16} color={colors.success} />
              </PressableScale>
            </View>
          </View>
          {list.map((e) => {
            const c = EXPENSE_CAT[e.category];
            return (
              <Animated.View key={e.id} entering={FadeInDown.delay(Math.min(n++, 12) * 40).springify()} exiting={FadeOut} layout={LinearTransition.springify()}>
                <PressableScale onPress={() => (canEdit ? nav.navigate('ExpenseForm', { ownerId, expenseId: e.id, expense: e }) : e.receiptUrl ? openReceipt(e.receiptUrl, e.receiptMime, setViewer) : undefined)} scaleTo={0.98} style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 20, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
                  <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.color, alignItems: 'center', justifyContent: 'center' }}><MIcon name={c.icon} size={18} /></View>
                  <View style={{ flex: 1, marginLeft: spacing.md }}>
                    <Text style={type.body} numberOfLines={1}>{e.description}</Text>
                    <Text style={type.tiny} numberOfLines={1}>{fmtDate(e.spentAt)}{e.scope === 'HOUSE' ? ' · house' : ''}{e.paidBy && people.length > 1 ? ` · paid by ${e.paidBy.name}` : ''}{e.vendor ? ` · ${e.vendor}` : ''}{e.animal ? ` · ${e.animal.name}` : ''}{e.flock ? ` · ${e.flock.name}` : ''}{e.item ? ' · stock' : ''}</Text>
                  </View>
                  {e.receiptUrl ? <Icon name="document-attach-outline" size={16} color={colors.muted} style={{ marginRight: 6 }} /> : null}
                  <Text style={[type.body, { fontWeight: '700', fontVariant: ['tabular-nums'] }]}>{fmtMoney(e.amount, e.currency)}</Text>
                </PressableScale>
              </Animated.View>
            );
          })}
        </View>
      ))}
      {!q.data.items.length ? <Empty icon="receipt-outline" text="No expenses recorded." /> : null}
      {canEdit ? <Button title="Add expense" icon="add" onPress={() => nav.navigate('ExpenseForm', { ownerId })} style={{ marginTop: spacing.md }} /> : null}
      <MediaViewer item={viewer} onClose={() => setViewer(null)} />
    </View>
  );
}

// ================================================================== item detail
const MOVE_META = {
  OPENING: { icon: 'archive-outline', label: 'Opening stock', color: colors.ink },
  PURCHASE: { icon: 'cart-outline', label: 'Bought', color: colors.success },
  USAGE: { icon: 'remove-circle-outline', label: 'Used', color: colors.ink },
  ADJUSTMENT: { icon: 'clipboard-outline', label: 'Stock count', color: colors.muted },
  WASTE: { icon: 'trash-outline', label: 'Wasted', color: colors.danger },
} as const;

export function InventoryItemScreen({ navigation, route }: ScreenProps<'InventoryItem'>) {
  const invalidate = useInvalidateFarm();
  const q = useQuery({ queryKey: ['farm', 'item', route.params.itemId], queryFn: () => farmApi.item(route.params.itemId) });
  const [viewer, setViewer] = useState<ViewerItem | null>(null);
  const [busy, setBusy] = useState(false);
  const undo = useMutation({
    mutationFn: (id: number) => farmApi.undo(id),
    onSuccess: invalidate,
    onError: (e) => Alert.alert('Could not undo', errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => farmApi.removeItem(route.params.itemId),
    onSuccess: () => {
      invalidate();
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not remove', errorMessage(e)),
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { item, movements, currency, permissions } = q.data;
  const cat = ITEM_CAT[item.category];
  const changePhoto = async () => {
    const picked = await askForMedia(item.photoUrl ? 'Change photo' : 'Add a photo', 'photo');
    if (!picked) return;
    setBusy(true);
    try {
      await farmApi.setItemPhoto(item.id, picked.file);
      invalidate();
    } catch (e) {
      Alert.alert('Upload failed', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const onPhoto = () => {
    if (item.photoUrl) setViewer({ url: item.photoUrl, kind: 'image', title: item.name });
    else if (permissions.edit) changePhoto();
  };

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar
        onBack={() => navigation.goBack()}
        right={permissions.edit ? <IconButton icon="create-outline" onPress={() => navigation.navigate('ItemForm', { ownerId: item.ownerId, item })} accessibilityLabel="Edit item" /> : undefined}
      />
      <FadeIn>
        <Card tone={item.isOut ? 'pink' : item.isLow ? 'peach' : cat.tone}>
          <View style={styles.row}>
            <PressableScale onPress={onPhoto} disabled={busy || (!item.photoUrl && !permissions.edit)} accessibilityLabel={item.photoUrl ? 'View photo' : 'Add a photo'}>
              {item.photoUrl ? (
                <Image source={{ uri: mediaUri(item.photoUrl) }} style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: colors.border }} />
              ) : (
                <View style={[styles.iconCircle, { width: 64, height: 64, borderRadius: 20 }]}>
                  <MIcon name={cat.icon} size={26} />
                  {permissions.edit ? (
                    <View style={{ position: 'absolute', right: -4, bottom: -4, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={busy ? 'hourglass-outline' : 'camera'} size={13} color={colors.white} />
                    </View>
                  ) : null}
                </View>
              )}
            </PressableScale>
            <View style={{ flex: 1 }}>
              <Text style={type.h2} numberOfLines={2}>{item.name}</Text>
              <Text style={[type.tiny, { color: colors.text }]}>{cat.label}{item.supplier ? ` · ${item.supplier}` : ''}</Text>
            </View>
          </View>
          <View style={[styles.rowCenter, { alignItems: 'flex-end', marginTop: spacing.lg }]}>
            <AnimatedNumber value={item.quantity} decimals={item.quantity % 1 ? 1 : 0} style={type.number} />
            <Text style={[type.h2, { marginLeft: 6, marginBottom: 8 }]}>{item.unit}</Text>
          </View>
          {item.packs != null && item.packLabel ? <Text style={type.small}>{fmtNum(item.packs)} {item.packLabel}{item.packs === 1 ? '' : 's'} of {fmtNum(item.packSize!)} {item.unit}</Text> : null}
          <StockBar item={item} />
          <View style={[styles.row, { marginTop: spacing.lg }]}>
            {[
              { label: 'Value', value: fmtMoney(item.stockValue, currency) },
              { label: `Per ${item.unit}`, value: fmtMoney(item.avgUnitCost, currency) },
              { label: 'Lasts', value: item.daysLeft != null ? `~${item.daysLeft} d` : '–' },
            ].map((m) => (
              <View key={m.label} style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 16, padding: 10 }}>
                <Text style={type.h3} numberOfLines={1}>{m.value}</Text>
                <Text style={type.tiny}>{m.label}</Text>
              </View>
            ))}
          </View>
          <View style={[styles.rowCenter, { gap: 6, marginTop: spacing.md, flexWrap: 'wrap' }]}>
            {item.lowStockThreshold != null ? <Flag text={`Alert below ${fmtNum(item.lowStockThreshold)} ${item.unit}`} color={item.isLow ? colors.danger : colors.muted} icon="notifications-outline" /> : null}
            {item.expiryDate ? <Flag text={`Expiry ${fmtDate(item.expiryDate)}`} color={item.isExpiring ? colors.danger : colors.muted} icon="time-outline" /> : null}
          </View>
        </Card>
      </FadeIn>

      {permissions.edit ? (
        <FadeIn index={1} style={[styles.row, { marginBottom: spacing.sm }]}>
          <Button title="Use" icon="remove-circle-outline" onPress={() => navigation.navigate('UseItem', { ownerId: item.ownerId, itemId: item.id })} style={{ flex: 1 }} />
          <Button title="Add stock" icon="cart-outline" variant="outline" onPress={() => navigation.navigate('AddStock', { itemId: item.id })} style={{ flex: 1 }} />
          <IconButton icon="clipboard-outline" onPress={() => navigation.navigate('AdjustStock', { itemId: item.id })} accessibilityLabel="Count or waste" />
        </FadeIn>
      ) : null}

      <Section title="History">
        {movements.map((m, i) => {
          const meta = MOVE_META[m.type];
          const canUndo = permissions.edit && m.refType !== 'medication_dose';
          return (
            <Animated.View key={m.id} entering={FadeInDown.delay(Math.min(i, 10) * 40).springify()} layout={LinearTransition.springify()}>
              <View style={[styles.rowCenter, { alignItems: 'flex-start', backgroundColor: colors.card, borderRadius: 20, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
                <View style={[styles.iconCircle, { backgroundColor: colors.soft }]}><Icon name={meta.icon} size={18} color={meta.color} /></View>
                <View style={{ flex: 1, marginLeft: spacing.md }}>
                  <View style={styles.rowBetween}>
                    <Text style={type.body}>
                      {m.refType === 'medication_dose' ? 'Medicine dose' : meta.label}{' '}
                      <Text style={{ fontWeight: '700', color: m.quantity > 0 ? colors.success : colors.ink }}>{m.type === 'USAGE' || m.type === 'WASTE' ? fmtNum(Math.abs(m.quantity)) : `${m.quantity > 0 ? '+' : ''}${fmtNum(m.quantity)}`} {item.unit}</Text>
                    </Text>
                    {m.totalCost ? <Text style={[type.small, { color: colors.ink }]}>{fmtMoney(m.totalCost, currency)}</Text> : null}
                  </View>
                  {m.animals.length ? (
                    <Text style={[type.tiny, { color: colors.text, marginTop: 2 }]} numberOfLines={2}>
                      {m.animals.length > 1 ? `${m.animals.length} animals: ` : ''}{m.animals.map((a) => `${a.name}${m.animals.length > 1 ? ` ${fmtNum(a.quantity)}` : ''}`).join(', ')}
                    </Text>
                  ) : null}
                  <Text style={type.tiny}>{relative(m.occurredAt)}{m.by ? ` · ${m.by}` : ''}{m.note ? ` · ${m.note}` : ''}</Text>
                </View>
                {canUndo ? (
                  <PressableScale
                    onPress={() =>
                      Alert.alert('Undo this entry?', m.animals.length > 1 ? `Puts ${fmtNum(Math.abs(m.quantity))} ${item.unit} back and removes it from all ${m.animals.length} animals.` : 'The stock change and its cost record are removed.', [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Undo', style: 'destructive', onPress: () => undo.mutate(m.id) },
                      ])
                    }
                    style={{ padding: 4, marginLeft: 4 }}
                  >
                    <Icon name="arrow-undo-outline" size={18} color={colors.muted} />
                  </PressableScale>
                ) : null}
              </View>
            </Animated.View>
          );
        })}
        {!movements.length ? <Empty icon="time-outline" text="No stock history yet." /> : null}
      </Section>
      {permissions.manage ? (
        <Button
          variant="ghost"
          icon="archive-outline"
          title="Remove item"
          onPress={() =>
            Alert.alert(`Remove ${item.name}?`, 'Items with history are archived so past costs stay correct.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => remove.mutate() },
            ])
          }
        />
      ) : null}
      <MediaViewer
        item={viewer}
        onClose={() => setViewer(null)}
        actions={
          permissions.edit
            ? [
                { label: 'Change', icon: 'camera-outline', onPress: () => { setViewer(null); setTimeout(changePhoto, 350); } },
                {
                  label: 'Remove',
                  icon: 'trash-outline',
                  danger: true,
                  onPress: () => { setViewer(null); farmApi.removeItemPhoto(item.id).then(invalidate).catch((e) => Alert.alert('Error', errorMessage(e))); },
                },
              ]
            : []
        }
      />
    </Screen>
  );
}

// ================================================================== item form
export function ItemFormScreen({ navigation, route }: ScreenProps<'ItemForm'>) {
  const invalidate = useInvalidateFarm();
  const editing = route.params?.item;
  const [name, setName] = useState(editing?.name || '');
  const [category, setCategory] = useState<ItemCategory>(editing?.category || 'MEDICINE');
  const [unit, setUnit] = useState(editing?.unit || 'ml');
  const [packLabel, setPackLabel] = useState(editing?.packLabel || '');
  const [packSize, setPackSize] = useState(editing?.packSize ? String(editing.packSize) : '');
  const [threshold, setThreshold] = useState(editing?.lowStockThreshold != null ? String(editing.lowStockThreshold) : '');
  const [expiry, setExpiry] = useState<Date | null>(editing?.expiryDate ? new Date(editing.expiryDate) : null);
  const [supplier, setSupplier] = useState(editing?.supplier || '');
  const [packs, setPacks] = useState('1');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [recordExpense, setRecordExpense] = useState(true);
  const [scope, setScope] = useState<CostScope>(editing?.scope || 'FARM');
  const units = ITEM_CAT[category].units;

  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error('Name is required');
      const body: Record<string, unknown> = {
        name: name.trim(), category, scope, unit, packLabel: packLabel.trim() || null, packSize: num(packSize) ?? null,
        lowStockThreshold: num(threshold) ?? null, expiryDate: expiry?.toISOString() ?? null, supplier: supplier.trim() || null,
      };
      if (editing) return farmApi.updateItem(editing.id, body);
      const opening = num(packSize) ? { packs: num(packs) } : { quantity: num(qty) };
      if (opening.packs || opening.quantity) body.initial = { ...opening, totalCost: num(cost) ?? 0, recordExpense };
      return farmApi.createItem({ ...body, ownerId: route.params?.ownerId });
    },
    onSuccess: (item) => {
      invalidate();
      if (editing) navigation.goBack();
      else navigation.replace('InventoryItem', { itemId: item.id });
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });

  const openingQty = num(packSize) ? (num(packs) || 0) * (num(packSize) || 0) : num(qty) || 0;
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn><RichTitle text={editing ? 'Edit **item**' : 'Add a stock\n**item**'} size={34} /></FadeIn>
      <View style={{ marginTop: spacing.xl }}>
        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Albendazole 10% drench" />
        <Chips label="Category" options={ITEM_CATS.map((c) => c.key)} value={category} onChange={(c) => { setCategory(c); if (!ITEM_CAT[c].units.includes(unit)) setUnit(ITEM_CAT[c].units[0]); if (c === 'HOUSEHOLD') setScope('HOUSE'); }} labels={Object.fromEntries(ITEM_CATS.map((c) => [c.key, c.label]))} />
        <Chips label="Bought for" options={['FARM', 'HOUSE'] as const} value={scope} onChange={setScope} labels={{ FARM: 'Farm / animals', HOUSE: 'House' }} />
        <Chips label="Measured in" options={[...new Set([...units, unit])]} value={unit} onChange={setUnit} />
        <Card tone="sky">
          <Text style={[type.small, { color: colors.text, marginBottom: spacing.md }]}>Comes in packs? e.g. a <Text style={{ fontWeight: '700' }}>bottle</Text> of <Text style={{ fontWeight: '700' }}>1000 {unit}</Text></Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}><Field label="Pack name" value={packLabel} onChangeText={setPackLabel} placeholder="bottle, bag, vial" /></View>
            <View style={{ flex: 1 }}><Field label={`Pack size (${unit})`} value={packSize} onChangeText={setPackSize} keyboardType="decimal-pad" placeholder="1000" /></View>
          </View>
        </Card>
        <Field label={`Alert me below (${unit})`} value={threshold} onChangeText={setThreshold} keyboardType="decimal-pad" placeholder="optional" />
        <DateField label="Expiry date" value={expiry} onChange={setExpiry} optional />
        <Field label="Supplier" value={supplier} onChangeText={setSupplier} placeholder="optional" />
        {!editing ? (
          <Card tone="lime">
            <Text style={[type.h3, { marginBottom: spacing.md }]}>What you have now</Text>
            {num(packSize) ? (
              <Field label={`Number of ${packLabel || 'pack'}s`} value={packs} onChangeText={setPacks} keyboardType="decimal-pad" />
            ) : (
              <Field label={`Quantity (${unit})`} value={qty} onChangeText={setQty} keyboardType="decimal-pad" placeholder="0" />
            )}
            <Field label="Total price paid" value={cost} onChangeText={setCost} keyboardType="decimal-pad" placeholder="0" />
            {openingQty ? <Text style={[type.small, { color: colors.text, marginTop: -spacing.sm, marginBottom: spacing.md }]}>= {fmtNum(openingQty)} {unit}{num(cost) ? ` at ${(num(cost)! / openingQty).toFixed(3)} per ${unit}` : ''}</Text> : null}
            <Toggle label="Add to expenses" icon="receipt-outline" value={recordExpense} onChange={setRecordExpense} />
          </Card>
        ) : null}
        <Button title={editing ? 'Save changes' : 'Add item'} icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} />
      </View>
    </Screen>
  );
}

// ================================================================== use item
type Mode = 'EACH' | 'WEIGHT' | 'TOTAL';

export function UseItemScreen({ navigation, route }: ScreenProps<'UseItem'>) {
  const invalidate = useInvalidateFarm();
  const { user } = useAuth();
  const ownerId = route.params?.ownerId ?? user!.id;
  const items = useQuery({ queryKey: ['farm', 'items', ownerId], queryFn: () => farmApi.items({ ownerId }) });
  const animalsQ = useQuery({ queryKey: ['animals', '', 'ACTIVE'], queryFn: () => animalsApi.list({ status: 'ACTIVE' }) });
  const [itemId, setItemId] = useState<number | undefined>(route.params?.itemId);
  const [selected, setSelected] = useState<number[]>(route.params?.animalId ? [route.params.animalId] : []);
  const [mode, setMode] = useState<Mode>(route.params?.animalId ? 'EACH' : 'EACH');
  const [amount, setAmount] = useState('');
  const [perKg, setPerKg] = useState('');
  const [perKgOf, setPerKgOf] = useState('50'); // "1 ml per 50 kg"
  const [note, setNote] = useState('');
  const [health, setHealth] = useState<'NONE' | 'DEWORMING' | 'VACCINATION' | 'OTHER'>('NONE');
  const [nextDue, setNextDue] = useState<Date | null>(null);
  const [done, setDone] = useState<{ used: number; cost: number; animals: number; left: number; unit: string; name: string } | null>(null);

  const herdAnimals: Animal[] = (animalsQ.data?.items || []).filter((a) => (a.ownerId ?? ownerId) === ownerId);
  const item = items.data?.items.find((i) => i.id === itemId);
  const currency = items.data?.currency || user?.currency || 'USD';
  const chosen = herdAnimals.filter((a) => selected.includes(a.id));
  const per = num(amount) || 0;
  const ratio = (num(perKg) || 0) / (num(perKgOf) || 1);
  const lines =
    mode === 'TOTAL'
      ? []
      : chosen.map((a) => ({ animal: a, quantity: mode === 'WEIGHT' ? Math.round((a.currentWeightKg || 0) * ratio * 1000) / 1000 : per }));
  const total = mode === 'TOTAL' ? per : lines.reduce((s, l) => s + l.quantity, 0);
  const missingWeight = mode === 'WEIGHT' ? chosen.filter((a) => !a.currentWeightKg) : [];
  const after = item ? item.quantity - total : 0;
  const cost = item ? total * item.avgUnitCost : 0;

  const submit = useMutation({
    mutationFn: () => {
      if (!item) throw new Error('Pick an item');
      const body: Record<string, unknown> = { note: note.trim() || undefined };
      if (mode === 'TOTAL') body.quantity = per;
      else if (mode === 'WEIGHT') Object.assign(body, { animalIds: selected, perKg: ratio });
      else Object.assign(body, { animalIds: selected, quantityPerAnimal: per });
      if (health !== 'NONE' && mode !== 'TOTAL') body.logHealth = { type: health, nextDueDate: nextDue?.toISOString() ?? null };
      return farmApi.use(item.id, body);
    },
    onSuccess: (r) => {
      invalidate();
      setDone({ used: r.used, cost: r.cost, animals: r.animals, left: r.item.quantity, unit: r.item.unit, name: r.item.name });
    },
    onError: (e) => {
      const d = apiErrorDetails(e);
      Alert.alert(d.code === 'BAD_REQUEST' && (e as any)?.response?.data?.error?.details?.reason === 'INSUFFICIENT_STOCK' ? 'Not enough stock' : 'Could not save', errorMessage(e));
    },
  });

  if (done) {
    return (
      <Screen>
        <BackBar onBack={() => navigation.goBack()} />
        <Animated.View entering={ZoomIn.springify()} style={{ alignItems: 'center', marginTop: spacing.xxl }}>
          <View style={{ width: 110, height: 110, borderRadius: 55, backgroundColor: colors.limeStrong, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="checkmark" size={56} />
          </View>
          <Text style={[type.h1, { marginTop: spacing.xl, textAlign: 'center' }]}>Used {fmtNum(done.used)} {done.unit}</Text>
          <Text style={[type.body, { color: colors.muted, textAlign: 'center', marginTop: 4 }]}>
            {done.name}{done.animals ? ` on ${done.animals} animal${done.animals > 1 ? 's' : ''}` : ''} · {fmtMoney(done.cost, currency)}
          </Text>
          <Text style={[type.h3, { marginTop: spacing.lg }]}>{fmtNum(done.left)} {done.unit} left</Text>
        </Animated.View>
        <Button title="Done" onPress={() => navigation.goBack()} style={{ marginTop: spacing.xxl }} />
        <Button variant="outline" title="Use something else" onPress={() => { setDone(null); setItemId(undefined); setAmount(''); setPerKg(''); setNote(''); }} style={{ marginTop: spacing.md }} />
      </Screen>
    );
  }

  if (items.isLoading || animalsQ.isLoading) return <Loading />;
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn><RichTitle text={'Use from\n**stock**'} size={34} /></FadeIn>

      <Section title="What did you use?">
        {items.data?.items.length ? (
          <View style={styles.chipsWrap}>
            {items.data.items.map((i) => {
              const on = i.id === itemId;
              return (
                <PressableScale key={i.id} onPress={() => setItemId(i.id)} style={[styles.chip, { flexDirection: 'row', alignItems: 'center', backgroundColor: on ? colors.ink : colors.card, borderColor: on ? colors.ink : colors.border }]}>
                  <MIcon name={ITEM_CAT[i.category].icon} size={14} color={on ? colors.white : colors.ink} />
                  <Text style={[styles.chipText, { marginLeft: 6, color: on ? colors.white : colors.text }]}>{i.name}</Text>
                </PressableScale>
              );
            })}
          </View>
        ) : (
          <Empty icon="cube-outline" text="No stock items yet." action={<Button small title="Add item" icon="add" onPress={() => navigation.navigate('ItemForm', { ownerId })} />} />
        )}
        {item ? (
          <Animated.View entering={FadeInDown.springify()} style={{ marginTop: spacing.md }}>
            <Text style={type.small}>In stock: <Text style={{ color: colors.ink, fontWeight: '700' }}>{fmtStock(item.quantity, item.unit, item.packSize, item.packLabel)}</Text> · {fmtMoney(item.avgUnitCost, currency)} per {item.unit}</Text>
          </Animated.View>
        ) : null}
      </Section>

      <SegmentTabs options={['EACH', 'WEIGHT', 'TOTAL'] as const} value={mode} onChange={setMode} labels={{ EACH: 'Same each', WEIGHT: 'By weight', TOTAL: 'No animals' }} style={{ marginBottom: spacing.lg }} />

      {mode !== 'TOTAL' ? (
        <Section
          title={`Animals${selected.length ? ` (${selected.length})` : ''}`}
          action={<Button small variant="ghost" title={selected.length === herdAnimals.length ? 'Clear' : 'Select all'} onPress={() => setSelected(selected.length === herdAnimals.length ? [] : herdAnimals.map((a) => a.id))} />}
        >
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {herdAnimals.map((a, i) => {
              const on = selected.includes(a.id);
              return (
                <Animated.View key={a.id} entering={ZoomIn.delay(i * 30)}>
                  <PressableScale onPress={() => setSelected((s) => (on ? s.filter((x) => x !== a.id) : [...s, a.id]))} style={{ alignItems: 'center', width: 72 }}>
                    <View style={{ borderWidth: 2.5, borderColor: on ? colors.ink : 'transparent', borderRadius: 30, padding: 2 }}>
                      <AnimalAvatar url={a.profilePhotoUrl} species={a.species} size={50} />
                      {on ? (
                        <Animated.View entering={ZoomIn.springify()} style={{ position: 'absolute', right: -4, top: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
                          <Icon name="checkmark" size={13} color={colors.white} />
                        </Animated.View>
                      ) : null}
                    </View>
                    <Text style={[type.tiny, { color: on ? colors.ink : colors.muted, fontWeight: on ? '700' : '400' }]} numberOfLines={1}>{a.name}</Text>
                    {mode === 'WEIGHT' ? <Text style={[type.tiny, { fontSize: 10 }]}>{a.currentWeightKg ? `${Math.round(a.currentWeightKg)} kg` : 'no weight'}</Text> : null}
                  </PressableScale>
                </Animated.View>
              );
            })}
          </View>
          {!herdAnimals.length ? <Text style={type.small}>No active animals in this farm.</Text> : null}
          <View style={{ height: spacing.lg }} />
        </Section>
      ) : null}

      {mode === 'WEIGHT' ? (
        <Card tone="sky">
          <Text style={[type.small, { color: colors.text, marginBottom: spacing.md }]}>Dose from the label, e.g. 1 ml per 50 kg</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}><Field label={item?.unit || 'Amount'} value={perKg} onChangeText={setPerKg} keyboardType="decimal-pad" placeholder="1" /></View>
            <Text style={[type.body, { marginTop: 8 }]}>per</Text>
            <View style={{ flex: 1 }}><Field label="kg body weight" value={perKgOf} onChangeText={setPerKgOf} keyboardType="decimal-pad" placeholder="50" /></View>
          </View>
          {missingWeight.length ? <Text style={[type.tiny, { color: colors.danger }]}>No weight for {missingWeight.map((a) => a.name).join(', ')}: weigh them or use "Same each".</Text> : null}
        </Card>
      ) : (
        <Field label={mode === 'TOTAL' ? `Total used${item ? ` (${item.unit})` : ''}` : `Amount per animal${item ? ` (${item.unit})` : ''}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="50" />
      )}

      {mode !== 'TOTAL' ? (
        <>
          <Chips label="Also record on each animal's health" options={['NONE', 'DEWORMING', 'VACCINATION', 'OTHER'] as const} value={health} onChange={setHealth} labels={{ NONE: 'No', DEWORMING: 'Deworming', VACCINATION: 'Vaccination', OTHER: 'Treatment' }} />
          {health !== 'NONE' ? <DateField label="Next due (creates a reminder)" value={nextDue} onChange={setNextDue} optional /> : null}
        </>
      ) : null}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="optional" />

      {item && total > 0 ? (
        <Animated.View entering={FadeInDown.springify()} layout={LinearTransition.springify()}>
          <Card tone={after < 0 ? 'pink' : 'lime'}>
            <Text style={type.h3}>
              {mode !== 'TOTAL' && lines.length ? `${lines.length} × ` : ''}
              {mode === 'EACH' ? `${fmtNum(per)} ${item.unit} = ` : ''}{fmtNum(total)} {item.unit}
            </Text>
            {mode === 'WEIGHT' && lines.length ? (
              <Text style={[type.tiny, { color: colors.text, marginTop: 4 }]}>{lines.map((l) => `${l.animal.name} ${fmtNum(l.quantity)}`).join(' · ')}</Text>
            ) : null}
            <Text style={[type.small, { color: colors.text, marginTop: 6 }]}>
              Leaves {fmtNum(after)} {item.unit} · costs {fmtMoney(cost, currency)}{lines.length > 1 ? ` (${fmtMoney(cost / lines.length, currency)} each)` : ''}
            </Text>
            {after < 0 ? <Text style={[type.small, { color: colors.danger, marginTop: 4, fontWeight: '700' }]}>Not enough in stock: add stock first.</Text> : null}
          </Card>
        </Animated.View>
      ) : null}

      <Button
        title="Record use"
        icon="checkmark"
        onPress={() => submit.mutate()}
        loading={submit.isPending}
        disabled={!item || !(total > 0) || after < 0 || (mode !== 'TOTAL' && !selected.length) || missingWeight.length > 0}
      />
    </Screen>
  );
}

// ================================================================== add stock / adjust
export function AddStockScreen({ navigation, route }: ScreenProps<'AddStock'>) {
  const invalidate = useInvalidateFarm();
  const q = useQuery({ queryKey: ['farm', 'item', route.params.itemId], queryFn: () => farmApi.item(route.params.itemId) });
  const [packs, setPacks] = useState('1');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [supplier, setSupplier] = useState('');
  const [expiry, setExpiry] = useState<Date | null>(null);
  const [record, setRecord] = useState(true);
  const { user } = useAuth();
  const [paidById, setPaidById] = useState<number | null>(user?.id ?? null);
  const item = q.data?.item;
  const save = useMutation({
    mutationFn: () =>
      farmApi.purchase(route.params.itemId, {
        ...(item?.packSize ? { packs: num(packs) } : { quantity: num(qty) }),
        totalCost: num(cost) ?? 0,
        supplier: supplier.trim() || undefined,
        expiryDate: expiry ? expiry.toISOString() : undefined,
        recordExpense: record,
        paidById: record ? paidById ?? undefined : undefined,
      }),
    onSuccess: () => {
      invalidate();
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  if (!item) return <Loading />;
  const adding = item.packSize ? (num(packs) || 0) * item.packSize : num(qty) || 0;
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} title={item.name} />
      <FadeIn><RichTitle text={'Add\n**stock**'} size={34} /></FadeIn>
      <View style={{ marginTop: spacing.xl }}>
        {item.packSize ? (
          <Field label={`Number of ${item.packLabel || 'pack'}s (${fmtNum(item.packSize)} ${item.unit} each)`} value={packs} onChangeText={setPacks} keyboardType="decimal-pad" />
        ) : (
          <Field label={`Quantity (${item.unit})`} value={qty} onChangeText={setQty} keyboardType="decimal-pad" />
        )}
        <Field label="Total price paid" value={cost} onChangeText={setCost} keyboardType="decimal-pad" placeholder="0" />
        <Field label="Supplier" value={supplier} onChangeText={setSupplier} placeholder={item.supplier || 'optional'} />
        <DateField label="Expiry of this batch" value={expiry} onChange={setExpiry} optional />
        <Toggle label="Add to expenses" icon="receipt-outline" value={record} onChange={setRecord} />
        {record ? <PayerPicker ownerId={item.ownerId} value={paidById} onChange={setPaidById} /> : null}
        {adding ? (
          <Card tone="lime">
            <Text style={type.h3}>+{fmtNum(adding)} {item.unit} → {fmtNum(item.quantity + adding)} {item.unit}</Text>
            {num(cost) ? <Text style={[type.small, { color: colors.text }]}>{fmtMoney(num(cost)! / adding, q.data!.currency)} per {item.unit}</Text> : null}
          </Card>
        ) : null}
        <Button title="Add stock" icon="cart-outline" onPress={() => save.mutate()} loading={save.isPending} disabled={!adding} />
      </View>
    </Screen>
  );
}

export function AdjustStockScreen({ navigation, route }: ScreenProps<'AdjustStock'>) {
  const invalidate = useInvalidateFarm();
  const q = useQuery({ queryKey: ['farm', 'item', route.params.itemId], queryFn: () => farmApi.item(route.params.itemId) });
  const [mode, setMode] = useState<'COUNT' | 'WASTE'>('COUNT');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState<'EXPIRED' | 'SPILLED' | 'DAMAGED' | 'OTHER'>('EXPIRED');
  const [note, setNote] = useState('');
  const item = q.data?.item;
  const save = useMutation({
    mutationFn: () =>
      farmApi.adjust(route.params.itemId, mode === 'COUNT' ? { newQuantity: num(value), reason: 'COUNT', note } : { wasteQuantity: num(value), reason, note }),
    onSuccess: () => {
      invalidate();
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  if (!item) return <Loading />;
  const v = num(value);
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} title={item.name} />
      <FadeIn><RichTitle text={mode === 'COUNT' ? 'Stock\n**count**' : 'Record\n**waste**'} size={34} /></FadeIn>
      <SegmentTabs options={['COUNT', 'WASTE'] as const} value={mode} onChange={setMode} labels={{ COUNT: 'Count', WASTE: 'Waste' }} style={{ marginVertical: spacing.lg }} />
      <Text style={[type.small, { marginBottom: spacing.md }]}>The app thinks you have <Text style={{ color: colors.ink, fontWeight: '700' }}>{fmtNum(item.quantity)} {item.unit}</Text>.</Text>
      <Field label={mode === 'COUNT' ? `Actual quantity (${item.unit})` : `Amount wasted (${item.unit})`} value={value} onChangeText={setValue} keyboardType="decimal-pad" />
      {mode === 'WASTE' ? <Chips label="Why" options={['EXPIRED', 'SPILLED', 'DAMAGED', 'OTHER'] as const} value={reason} onChange={setReason} labels={{ EXPIRED: 'Expired', SPILLED: 'Spilled', DAMAGED: 'Damaged', OTHER: 'Other' }} /> : null}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="optional" />
      {v != null ? (
        <Card tone={mode === 'WASTE' ? 'pink' : 'sky'}>
          <Text style={type.h3}>
            {mode === 'COUNT' ? `${v - item.quantity >= 0 ? '+' : ''}${fmtNum(v - item.quantity)} ${item.unit}` : `−${fmtNum(v)} ${item.unit} · ${fmtMoney(v * item.avgUnitCost, q.data!.currency)} lost`}
          </Text>
        </Card>
      ) : null}
      <Button title="Save" icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={v == null || (mode === 'WASTE' && !(v > 0))} />
    </Screen>
  );
}

// ================================================================== expense form
export function ExpenseFormScreen({ navigation, route }: ScreenProps<'ExpenseForm'>) {
  const invalidate = useInvalidateFarm();
  const { user } = useAuth();
  const editing = route.params?.expense;
  const ownerId = route.params?.ownerId ?? user!.id;
  const [category, setCategory] = useState<ExpenseCategory>(editing?.category || 'FEED');
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '');
  const [description, setDescription] = useState(editing?.description || '');
  const [vendor, setVendor] = useState(editing?.vendor || '');
  const [spentAt, setSpentAt] = useState<Date | null>(editing ? new Date(editing.spentAt) : new Date());
  const [animalId, setAnimalId] = useState<number | null>(editing?.animalId ?? route.params?.animalId ?? null);
  const [paidById, setPaidById] = useState<number | null>(editing ? editing.paidById ?? null : user!.id);
  const [scope, setScope] = useState<CostScope>(editing?.scope || 'FARM');
  // Costs from a health record, medicine course or flock are changed there; only "paid by" here.
  const linked = !!editing?.sourceType && editing.sourceType !== 'recurring_expense';
  const openSource = () => {
    if (editing?.flockId) navigation.navigate('Flock', { flockId: editing.flockId });
    else if (editing?.animalId) navigation.navigate('AnimalDetail', { animalId: editing.animalId, tab: editing.sourceType === 'medication' ? 'Medicine' : 'Health' });
  };
  // Receipt: what is saved on the server, plus a new file waiting to be uploaded on save.
  const [receipt] = useState<{ url: string; mime?: string | null } | null>(editing?.receiptUrl ? { url: editing.receiptUrl, mime: editing.receiptMime } : null);
  const [pending, setPending] = useState<UploadFile | null>(null);
  const [dropReceipt, setDropReceipt] = useState(false);
  const [viewer, setViewer] = useState<ViewerItem | null>(null);
  const animalsQ = useQuery({ queryKey: ['animals', '', 'ACTIVE'], queryFn: () => animalsApi.list({ status: 'ACTIVE' }) });
  const herdAnimals = (animalsQ.data?.items || []).filter((a) => (a.ownerId ?? ownerId) === ownerId);

  const save = useMutation({
    mutationFn: async () => {
      const body = linked
        ? { paidById: paidById ?? undefined }
        : { category, scope, amount: num(amount), description: description.trim() || EXPENSE_CAT[category].label, vendor: vendor.trim() || null, spentAt: spentAt?.toISOString(), animalId, paidById: paidById ?? undefined };
      const saved = editing ? await farmApi.updateExpense(editing.id, body) : await farmApi.addExpense({ ...body, ownerId });
      try {
        if (pending) await farmApi.setReceipt(saved.id, pending);
        else if (dropReceipt && editing?.receiptUrl) await farmApi.removeReceipt(saved.id);
      } catch (e) {
        // The expense itself is saved; only the slip failed.
        invalidate();
        throw new Error(`Expense saved, but the receipt did not upload: ${errorMessage(e)}`);
      }
      return saved;
    },
    onSuccess: () => {
      invalidate();
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => farmApi.removeExpense(editing!.id),
    onSuccess: () => {
      invalidate();
      navigation.goBack();
    },
  });

  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn><RichTitle text={editing ? 'Edit **expense**' : 'Add an\n**expense**'} size={34} /></FadeIn>
      <View style={{ marginTop: spacing.xl }}>
        {linked ? (
          <Card tone="sky">
            <Text style={type.tiny}>{editing?.sourceType === 'medication' ? 'From a medicine course' : editing?.sourceType === 'health_record' ? 'From a health record' : 'From a flock record'}</Text>
            <Text style={[type.h1, { marginTop: 4 }]}>{fmtMoney(editing!.amount, editing!.currency)}</Text>
            <Text style={type.body}>{editing!.description}</Text>
            <Text style={type.small}>{fmtDate(editing!.spentAt)} · {EXPENSE_CAT[editing!.category].label}</Text>
            <Text style={[type.small, { marginTop: spacing.md, color: colors.text }]}>Change the amount or delete it on the record it came from, so the record and your expenses always match.</Text>
            <Button small variant="outline" icon="open-outline" title="Open the record" onPress={openSource} style={{ marginTop: spacing.md, alignSelf: 'flex-start' }} />
          </Card>
        ) : (
          <>
          <Field label={`Amount (${user?.currency || 'USD'})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" style={{ fontSize: 28, fontWeight: '700' }} />
          <Text style={[styles.label, { marginBottom: spacing.sm }]}>Category</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.lg }}>
            {EXPENSE_CATS.map((c) => {
              const on = c.key === category;
              return (
                <PressableScale key={c.key} onPress={() => setCategory(c.key)} style={{ width: '23%', alignItems: 'center', paddingVertical: 10, borderRadius: 18, backgroundColor: on ? c.color : colors.card, borderWidth: 1.5, borderColor: on ? colors.ink : colors.border }}>
                  <MIcon name={c.icon} size={20} />
                  <Text style={[type.tiny, { marginTop: 4, color: colors.ink, fontWeight: on ? '700' : '400' }]} numberOfLines={1}>{c.label}</Text>
                </PressableScale>
              );
            })}
          </View>
          <Field label="What for" value={description} onChangeText={setDescription} placeholder={category === 'FUEL' ? 'Diesel 40 L for tractor' : category === 'VET' ? 'Vet visit' : 'Description'} />
          <Field label="Paid to" value={vendor} onChangeText={setVendor} placeholder="optional" />
          <DateField label="Date" value={spentAt} onChange={setSpentAt} />
            <Chips label="For" options={['FARM', 'HOUSE'] as const} value={scope} onChange={setScope} labels={{ FARM: 'Farm / animals', HOUSE: 'House' }} />
          </>
        )}
        <PayerPicker ownerId={ownerId} value={paidById} onChange={setPaidById} />
        <Text style={[styles.label, { marginBottom: spacing.sm }]}>Receipt / slip</Text>
        {pending || (receipt && !dropReceipt) ? (
          <View style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 20, padding: 10, marginBottom: spacing.lg, borderWidth: 1, borderColor: colors.border }]}>
            <PressableScale
              onPress={() => (pending ? setViewer({ url: pending.uri, kind: 'image', title: 'New receipt' }) : openReceipt(receipt!.url, receipt!.mime, setViewer))}
              accessibilityLabel="View receipt"
              style={[styles.rowCenter, { flex: 1 }]}
            >
              {!pending && isPdf(receipt?.url, receipt?.mime) ? (
                <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: colors.pink, alignItems: 'center', justifyContent: 'center' }}>
                  <MIcon name="file-pdf-box" size={28} />
                </View>
              ) : (
                <Image source={{ uri: pending ? pending.uri : mediaUri(receipt!.url) }} style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: colors.border }} />
              )}
              <View style={{ marginLeft: spacing.md, flex: 1 }}>
                <Text style={type.body}>{pending ? 'New slip attached' : 'Slip attached'}</Text>
                <Text style={type.tiny}>{pending ? 'Uploads when you save' : 'Tap to view'}</Text>
              </View>
            </PressableScale>
            <PressableScale
              onPress={() => (pending ? setPending(null) : setDropReceipt(true))}
              accessibilityLabel="Remove receipt"
              style={{ padding: 8 }}
            >
              <Icon name="close-circle" size={22} color={colors.muted} />
            </PressableScale>
          </View>
        ) : (
          <Button
            variant="outline"
            icon="camera-outline"
            title="Attach receipt photo"
            style={{ marginBottom: spacing.lg }}
            onPress={async () => {
              const picked = await askForMedia('Receipt / slip', 'photo');
              if (picked) { setPending(picked.file); setDropReceipt(false); }
            }}
          />
        )}
        {herdAnimals.length && !linked ? (
          <Chips label="For one animal? (optional)" options={['0', ...herdAnimals.map((a) => String(a.id))]} labels={{ 0: 'Whole farm', ...Object.fromEntries(herdAnimals.map((a) => [String(a.id), a.name])) }} value={String(animalId ?? 0)} onChange={(v) => setAnimalId(Number(v) || null)} />
        ) : null}
        {editing?.item ? <Text style={[type.tiny, { marginBottom: spacing.md }]}>Linked to a stock purchase of {editing.item.name}. Deleting this only removes the cost, not the stock.</Text> : null}
        <Button title={editing ? 'Save changes' : 'Add expense'} icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={!linked && !(num(amount)! > 0)} />
        {editing && !linked ? (
          <Button
            variant="ghost"
            icon="trash-outline"
            title="Delete expense"
            style={{ marginTop: spacing.md }}
            onPress={() => Alert.alert('Delete this expense?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() }])}
          />
        ) : null}
      </View>
      <MediaViewer item={viewer} onClose={() => setViewer(null)} />
    </Screen>
  );
}

// ================================================================== animal costs (Overview tab)
export function AnimalCostsCard({ animalId, canEdit, navigation }: { animalId: number; canEdit: boolean; navigation: Nav }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['farm', 'animal-costs', animalId], queryFn: () => farmApi.animalCosts(animalId) });
  if (!q.data) return null;
  const { totals, itemsUsed, expenses, currency } = q.data;
  const parts = [
    { label: 'Bought for', value: totals.purchase, color: '#F2C9A0' },
    { label: 'Items used', value: totals.items, color: '#A8B3F4' },
    { label: 'Bills (vet etc.)', value: totals.expenses, color: '#F3A9BE' },
  ];
  const sum = Math.max(1, totals.total);
  return (
    <Section title="Costs">
      <Card tone="white" index={0}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={type.tiny}>Total invested</Text>
            <Text style={[type.h1, { fontVariant: ['tabular-nums'] }]}>{fmtMoney(totals.total, currency)}</Text>
          </View>
          {totals.carePerDay != null ? (
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={type.tiny}>Care per day</Text>
              <Text style={type.h3}>{fmtMoney(totals.carePerDay, currency)}</Text>
            </View>
          ) : null}
        </View>
        {/* proportional strip */}
        <View style={{ flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', marginTop: spacing.md, backgroundColor: colors.soft }}>
          {parts.filter((p) => p.value > 0).map((p) => <View key={p.label} style={{ flex: p.value / sum, backgroundColor: p.color }} />)}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 4, marginTop: spacing.sm }}>
          {parts.map((p) => (
            <View key={p.label} style={styles.rowCenter}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.color, marginRight: 4 }} />
              <Text style={type.tiny}>{p.label} {fmtMoney(p.value, currency, { compact: true })}</Text>
            </View>
          ))}
        </View>
        {itemsUsed.length || expenses.length ? (
          <PressableScale onPress={() => setOpen((o) => !o)} style={[styles.rowCenter, { marginTop: spacing.md }]}>
            <Text style={[type.small, { color: colors.ink, fontWeight: '700' }]}>{open ? 'Hide details' : `What was used (${itemsUsed.length + expenses.length})`}</Text>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} style={{ marginLeft: 4 }} />
          </PressableScale>
        ) : null}
        {open ? (
          <Animated.View entering={FadeInDown.springify()}>
            {itemsUsed.map((u) => (
              <PressableScale key={u.itemId} onPress={() => navigation.navigate('InventoryItem', { itemId: u.itemId })} style={[styles.rowBetween, { paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }]}>
                <View style={[styles.rowCenter, { flex: 1 }]}>
                  <MIcon name={ITEM_CAT[u.category].icon} size={16} />
                  <Text style={[type.small, { marginLeft: 8, color: colors.text, flex: 1 }]} numberOfLines={1}>{u.name} · {fmtNum(u.quantity)} {u.unit}{u.times > 1 ? ` (${u.times}×)` : ''}</Text>
                </View>
                <Text style={[type.small, { color: colors.ink, fontWeight: '700' }]}>{fmtMoney(u.cost, currency)}</Text>
              </PressableScale>
            ))}
            {expenses.map((e) => (
              <View key={`e${e.id}`} style={[styles.rowBetween, { paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }]}>
                <View style={[styles.rowCenter, { flex: 1 }]}>
                  <MIcon name={EXPENSE_CAT[e.category].icon} size={16} />
                  <Text style={[type.small, { marginLeft: 8, color: colors.text, flex: 1 }]} numberOfLines={1}>{e.description} · {fmtDate(e.spentAt)}</Text>
                </View>
                <Text style={[type.small, { color: colors.ink, fontWeight: '700' }]}>{fmtMoney(e.amount, e.currency)}</Text>
              </View>
            ))}
          </Animated.View>
        ) : null}
        {canEdit ? (
          <View style={[styles.row, { marginTop: spacing.md }]}>
            <Button small icon="remove-circle-outline" title="Use stock" onPress={() => navigation.navigate('UseItem', { animalId })} style={{ flex: 1 }} />
            <Button small variant="outline" icon="add" title="Expense" onPress={() => navigation.navigate('ExpenseForm', { animalId })} style={{ flex: 1 }} />
          </View>
        ) : null}
      </Card>
    </Section>
  );
}

/** "Take from stock" picker for a medicine course. */
export function StockPicker({ ownerId, itemId, onItem, amount, onAmount, doses }: { ownerId?: number; itemId: number | null; onItem: (id: number | null) => void; amount: string; onAmount: (v: string) => void; doses?: number }) {
  const q = useQuery({ queryKey: ['farm', 'items', ownerId], queryFn: () => farmApi.items({ ownerId }), enabled: !!ownerId });
  const meds = (q.data?.items || []).filter((i) => ['MEDICINE', 'DEWORMER', 'VACCINE', 'SUPPLEMENT'].includes(i.category));
  const item = meds.find((i) => i.id === itemId);
  if (!meds.length) return null;
  const need = item && Number(amount) && doses ? Number(amount) * doses : null;
  return (
    <Card tone="sky">
      <View style={[styles.rowCenter, { marginBottom: spacing.sm }]}>
        <Icon name="cube-outline" size={16} />
        <Text style={[type.h3, { marginLeft: 6 }]}>Take from stock</Text>
      </View>
      <Text style={[type.tiny, { color: colors.text, marginBottom: spacing.md }]}>Each dose you mark as given is deducted from the farm stock.</Text>
      <Chips options={['0', ...meds.map((i) => String(i.id))]} labels={{ 0: 'Not from stock', ...Object.fromEntries(meds.map((i) => [String(i.id), i.name])) }} value={String(itemId ?? 0)} onChange={(v) => onItem(Number(v) || null)} />
      {item ? (
        <>
          <Field label={`Amount per dose (${item.unit})`} value={amount} onChangeText={onAmount} keyboardType="decimal-pad" placeholder="e.g. 10" />
          <Text style={[type.small, { color: need != null && need > item.quantity ? colors.danger : colors.text }]}>
            In stock {fmtNum(item.quantity)} {item.unit}{need != null ? ` · course needs ${fmtNum(need)} ${item.unit}${need > item.quantity ? ' (not enough)' : ''}` : ''}
          </Text>
        </>
      ) : null}
    </Card>
  );
}
