/**
 * Regular payments: caretaker salary, rent, electricity... Reminded before the
 * due date; "Pay" records the expense and moves on to the next period.
 */
import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { farmApi, recurringApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { CostScope, ExpenseCategory, Frequency, RecurringExpense } from '../api/types';
import { BackBar, Badge, Button, Card, Chips, DateField, FadeIn, Field, PressableScale, RichTitle, Screen, Section, Toggle, styles } from '../components/UI';
import { EXPENSE_CAT, EXPENSE_CATS } from '../components/Farm';
import { Icon, MIcon } from '../components/Icon';
import { useAuth } from '../auth/AuthContext';
import { colors, spacing, type } from '../theme';
import { fmtDate } from '../utils/format';
import { fmtMoney } from '../utils/money';
import type { RootStackParamList, ScreenProps } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;
const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));

const FREQ_LABEL: Record<Frequency, string> = { WEEKLY: 'Weekly', MONTHLY: 'Monthly', QUARTERLY: 'Every 3 months', YEARLY: 'Yearly' };
const PRESETS: { title: string; category: ExpenseCategory; scope: CostScope }[] = [
  { title: 'Caretaker salary', category: 'LABOR', scope: 'FARM' },
  { title: 'Shepherd salary', category: 'LABOR', scope: 'FARM' },
  { title: 'Electricity bill', category: 'UTILITIES', scope: 'FARM' },
  { title: 'Land / shed rent', category: 'UTILITIES', scope: 'FARM' },
  { title: 'House help salary', category: 'HOUSEHOLD', scope: 'HOUSE' },
];

const dueText = (r: RecurringExpense) =>
  !r.active ? 'Paused' : r.daysUntilDue < 0 ? `Overdue ${-r.daysUntilDue} day${r.daysUntilDue === -1 ? '' : 's'}` : r.daysUntilDue === 0 ? 'Due today' : r.daysUntilDue === 1 ? 'Due tomorrow' : `Due ${fmtDate(r.nextDueDate)}`;

/** Card at the top of Farm → Expenses. */
export function RegularPayments({ ownerId, canEdit, onPaid }: { ownerId: number; canEdit: boolean; onPaid: () => void }) {
  const nav = useNavigation<Nav>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['farm', 'recurring', ownerId], queryFn: () => recurringApi.list(ownerId) });
  const pay = useMutation({
    mutationFn: (r: RecurringExpense) => recurringApi.pay(r.id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['farm'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      onPaid();
      Alert.alert('Recorded', `${fmtMoney(res.expense.amount, q.data!.currency)} added to expenses. Next due ${fmtDate(res.recurring.nextDueDate)}.`);
    },
    onError: (e) => Alert.alert('Could not record', errorMessage(e)),
  });
  if (!q.data) return null;
  const { items, currency, monthlyTotal } = q.data;
  if (!items.length && !canEdit) return null;
  const confirmPay = (r: RecurringExpense) =>
    Alert.alert(`Pay ${r.title}?`, `${fmtMoney(r.amount, currency)}${r.payee ? ` to ${r.payee}` : ''} for ${fmtDate(r.nextDueDate)} is added to expenses.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Different amount', onPress: () => nav.navigate('RecurringForm', { recurring: r, ownerId }) },
      { text: 'Record payment', onPress: () => pay.mutate(r) },
    ]);
  return (
    <Section
      title="Regular payments"
      action={canEdit ? <Button small variant="ghost" icon="add" title="Add" onPress={() => nav.navigate('RecurringForm', { ownerId })} /> : undefined}
    >
      {items.length ? (
        <Card>
          {items.map((r, i) => {
            const c = EXPENSE_CAT[r.category];
            const tone = r.isDue ? colors.danger : r.isUpcoming ? colors.warning : colors.muted;
            return (
              <PressableScale
                key={r.id}
                onPress={() => canEdit && nav.navigate('RecurringForm', { recurring: r, ownerId })}
                scaleTo={0.98}
                style={[styles.rowCenter, { paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border, opacity: r.active ? 1 : 0.5 }]}
              >
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.color, alignItems: 'center', justifyContent: 'center' }}><MIcon name={c.icon} size={17} /></View>
                <View style={{ flex: 1, marginLeft: spacing.md }}>
                  <Text style={type.body} numberOfLines={1}>{r.title}{r.payee ? ` · ${r.payee}` : ''}</Text>
                  <Text style={[type.tiny, { color: tone, fontWeight: r.isDue ? '700' : '400' }]} numberOfLines={1}>
                    {fmtMoney(r.amount, currency)} · {FREQ_LABEL[r.frequency]} · {dueText(r)}{r.autoRecord ? ' · auto' : ''}
                  </Text>
                </View>
                {canEdit && r.active && (r.isDue || r.isUpcoming) ? (
                  <Button small title="Pay" icon="checkmark" onPress={() => confirmPay(r)} loading={pay.isPending && pay.variables?.id === r.id} />
                ) : (
                  <Icon name="chevron-forward" size={16} color={colors.muted} />
                )}
              </PressableScale>
            );
          })}
          <Text style={[type.tiny, { marginTop: spacing.sm }]}>About {fmtMoney(monthlyTotal, currency)} a month. You get a reminder before each one is due.</Text>
        </Card>
      ) : (
        <Card tone="sky" onPress={() => nav.navigate('RecurringForm', { ownerId })}>
          <View style={styles.row}>
            <MIcon name="calendar-sync-outline" size={24} />
            <View style={{ flex: 1 }}>
              <Text style={type.h3}>Caretaker salary, rent, bills</Text>
              <Text style={[type.small, { color: colors.text }]}>Set them up once: get a reminder before each is due and record it in one tap.</Text>
            </View>
          </View>
        </Card>
      )}
    </Section>
  );
}

export function RecurringFormScreen({ navigation, route }: ScreenProps<'RecurringForm'>) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const editing = route.params?.recurring;
  const ownerId = route.params?.ownerId ?? editing?.ownerId ?? user!.id;
  const [title, setTitle] = useState(editing?.title || 'Caretaker salary');
  const [payee, setPayee] = useState(editing?.payee || '');
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '');
  const [category, setCategory] = useState<ExpenseCategory>(editing?.category || 'LABOR');
  const [scope, setScope] = useState<CostScope>(editing?.scope || 'FARM');
  const [frequency, setFrequency] = useState<Frequency>(editing?.frequency || 'MONTHLY');
  const [due, setDue] = useState<Date | null>(editing ? new Date(editing.nextDueDate) : (() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() + 1, 1); // 1st of next month
  })());
  const [remind, setRemind] = useState(String(editing?.remindDaysBefore ?? 2));
  const [auto, setAuto] = useState(editing?.autoRecord ?? false);
  const [active, setActive] = useState(editing?.active ?? true);
  const [paidById, setPaidById] = useState<number | null>(editing?.paidById ?? null);
  const [payAmount, setPayAmount] = useState('');
  const people = useQuery({ queryKey: ['farm', 'people', ownerId], queryFn: () => farmApi.people(ownerId), staleTime: 60_000 }).data || [];
  const done = () => {
    qc.invalidateQueries({ queryKey: ['farm'] });
    navigation.goBack();
  };
  // Due dates are calendar days: send noon UTC of the chosen day so time zones can't shift it.
  const dueIso = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12)).toISOString();
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: title.trim(), payee: payee.trim() || null, amount: num(amount), category, scope, frequency,
        nextDueDate: dueIso(due || new Date()), remindDaysBefore: Number(remind), autoRecord: auto, active, paidById,
      };
      return editing ? recurringApi.update(editing.id, body) : recurringApi.create({ ...body, ownerId });
    },
    onSuccess: done,
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  const pay = useMutation({
    mutationFn: () => recurringApi.pay(editing!.id, { amount: num(payAmount) ?? undefined }),
    onSuccess: (r) => {
      Alert.alert('Recorded', `Added to expenses. Next due ${fmtDate(r.recurring.nextDueDate)}.`);
      done();
    },
    onError: (e) => Alert.alert('Could not record', errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => recurringApi.remove(editing!.id),
    onSuccess: done,
    onError: (e) => Alert.alert('Could not delete', errorMessage(e)),
  });
  const valid = title.trim() && (num(amount) ?? 0) > 0 && due;
  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn><RichTitle text={editing ? 'Regular\n**payment**' : 'Add a regular\n**payment**'} size={34} /></FadeIn>
      <View style={{ marginTop: spacing.xl }}>
        {!editing ? (
          <Chips
            label="Common"
            options={PRESETS.map((p) => p.title)}
            value={PRESETS.some((p) => p.title === title) ? title : null}
            onChange={(t) => {
              const p = PRESETS.find((x) => x.title === t)!;
              setTitle(p.title);
              setCategory(p.category);
              setScope(p.scope);
            }}
          />
        ) : null}
        <Field label="What is it *" value={title} onChangeText={setTitle} />
        <Field label="Paid to" value={payee} onChangeText={setPayee} placeholder="e.g. Ahmed (caretaker)" />
        <Field label={`Amount (${user?.currency || 'USD'}) *`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={{ fontSize: 24, fontWeight: '700' }} />
        <Chips label="How often" options={['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'] as const} value={frequency} onChange={setFrequency} labels={FREQ_LABEL} />
        <DateField label="Next due date *" value={due} onChange={setDue} />
        <Chips label="Remind me" options={['0', '1', '2', '3', '7'] as const} value={remind} onChange={setRemind} labels={{ 0: 'On the day', 1: '1 day before', 2: '2 days before', 3: '3 days before', 7: 'A week before' }} />
        <Chips label="Category" options={EXPENSE_CATS.map((c) => c.key)} value={category} onChange={setCategory} labels={Object.fromEntries(EXPENSE_CATS.map((c) => [c.key, c.label]))} />
        <Chips label="For" options={['FARM', 'HOUSE'] as const} value={scope} onChange={setScope} labels={{ FARM: 'Farm', HOUSE: 'House' }} />
        {people.length > 1 ? (
          <Chips
            label="Usually paid by"
            options={['0', ...people.map((p) => String(p.id))]}
            labels={{ 0: 'Whoever records it', ...Object.fromEntries(people.map((p) => [String(p.id), p.name])) }}
            value={String(paidById ?? 0)}
            onChange={(v) => setPaidById(Number(v) || null)}
          />
        ) : null}
        <Toggle icon="flash-outline" label="Add to expenses by itself on the due date" value={auto} onChange={setAuto} />
        {editing ? <Toggle icon="pause-circle-outline" label="Active" value={active} onChange={setActive} /> : null}
        <Button title={editing ? 'Save changes' : 'Save'} icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={!valid} />

        {editing && editing.active ? (
          <Card tone="lime" style={{ marginTop: spacing.xl }}>
            <Text style={type.h3}>Record this period's payment</Text>
            <Text style={[type.small, { color: colors.text }]}>For {fmtDate(editing.nextDueDate)}. Leave the amount empty to use {fmtMoney(editing.amount, user?.currency || 'USD')}.</Text>
            <Field label="Amount paid (if different)" value={payAmount} onChangeText={setPayAmount} keyboardType="decimal-pad" placeholder={String(editing.amount)} />
            <Button title="Record payment" icon="cash-outline" onPress={() => pay.mutate()} loading={pay.isPending} />
          </Card>
        ) : null}

        {editing?.recentPayments.length ? (
          <Section title="Recent payments">
            {editing.recentPayments.map((p) => (
              <View key={p.id} style={[styles.rowBetween, { paddingVertical: 8 }]}>
                <Text style={type.small}>{fmtDate(p.spentAt)}</Text>
                <Badge text={fmtMoney(p.amount, user?.currency || 'USD')} light />
              </View>
            ))}
          </Section>
        ) : null}

        {editing ? (
          <Button
            variant="ghost"
            icon="trash-outline"
            title="Delete schedule"
            style={{ marginTop: spacing.md }}
            onPress={() =>
              Alert.alert('Delete this schedule?', 'Payments already recorded stay in expenses.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() },
              ])
            }
          />
        ) : null}
      </View>
    </Screen>
  );
}
