/**
 * Switching between accounts saved on this phone: the list on Profile and
 * the "saved accounts" shortcut on the login screen.
 */
import React, { useState } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { MAX_ACCOUNTS, SessionGone, type SavedAccount } from '../auth/accounts';
import { getApiUrl, DEFAULT_API_URL } from '../config';
import { clearDoseAlerts } from '../services/localAlerts';
import { colors, spacing, type } from '../theme';
import { Icon } from './Icon';
import { FadeIn, PressableScale, styles } from './UI';

const initials = (name: string) => name.split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
const host = (url: string) => url.replace(/^https?:\/\//, '');

function Avatar({ name, active }: { name: string; active?: boolean }) {
  return (
    <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: active ? colors.ink : colors.soft, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: active ? colors.white : colors.ink, fontWeight: '700' }}>{initials(name)}</Text>
    </View>
  );
}

function AccountRow({
  a, active, busy, onPress, onLongPress, index,
}: { a: SavedAccount; active?: boolean; busy?: boolean; onPress?: () => void; onLongPress?: () => void; index: number }) {
  const otherServer = a.apiUrl !== DEFAULT_API_URL;
  return (
    <FadeIn index={index}>
      <PressableScale
        onPress={onPress}
        onLongPress={onLongPress}
        disabled={active || busy}
        scaleTo={0.98}
        accessibilityLabel={active ? `${a.name}, signed in` : `Switch to ${a.name}`}
        style={[styles.rowCenter, { backgroundColor: colors.card, borderRadius: 22, padding: spacing.md, marginBottom: spacing.sm, borderWidth: active ? 2 : 1, borderColor: active ? colors.ink : colors.border }]}
      >
        <Avatar name={a.name} active={active} />
        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <Text style={type.body} numberOfLines={1}>{a.name}{a.farmName ? ` · ${a.farmName}` : ''}</Text>
          <Text style={type.tiny} numberOfLines={1}>
            {a.email}{otherServer ? ` · ${host(a.apiUrl)}` : ''}
          </Text>
          {a.needsLogin && !active ? <Text style={[type.tiny, { color: colors.danger }]}>Signed out. Tap to log in again</Text> : null}
        </View>
        {busy ? <ActivityIndicator color={colors.ink} /> : active ? <Icon name="checkmark-circle" size={22} /> : <Icon name="swap-horizontal" size={18} color={colors.muted} />}
      </PressableScale>
    </FadeIn>
  );
}

/** Profile → Accounts: who's signed in, switch with one tap, add another. */
export function AccountSwitcher() {
  const { user, accounts, switchAccount, addAccount, forgetAccount } = useAuth();
  const [busy, setBusy] = useState<number | null>(null);
  if (!user) return null;
  const isCurrent = (a: SavedAccount) => a.id === user.id && a.apiUrl === getApiUrl();
  const current = accounts.find(isCurrent);
  const others = accounts.filter((a) => !isCurrent(a));

  const relogin = async (a: SavedAccount) => {
    await clearDoseAlerts().catch(() => {});
    await addAccount();
    Alert.alert('Log in again', `Log in as ${a.email} to use that account again.`);
  };

  const pick = async (a: SavedAccount) => {
    if (a.needsLogin) return relogin(a);
    setBusy(a.id);
    try {
      await clearDoseAlerts().catch(() => {});
      await switchAccount(a);
    } catch (e) {
      if (e instanceof SessionGone) {
        Alert.alert(`${a.name} was signed out`, 'Log in again to use that account.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Log in', onPress: () => relogin(a) },
        ]);
      } else {
        Alert.alert("Couldn't switch", errorMessage(e));
      }
    } finally {
      setBusy(null);
    }
  };

  const forget = (a: SavedAccount) =>
    Alert.alert(`Remove ${a.name}?`, 'Signs that account out of this phone. You can log in again any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => forgetAccount(a).catch(() => {}) },
    ]);

  const add = () =>
    Alert.alert('Add another account', `You'll stay signed in as ${user.name} and can switch back from Profile.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Continue', onPress: async () => { await clearDoseAlerts().catch(() => {}); await addAccount(); } },
    ]);

  return (
    <View>
      {current ? <AccountRow a={current} active index={0} /> : null}
      {others.map((a, i) => (
        <AccountRow key={`${a.apiUrl}#${a.id}`} a={a} index={i + 1} busy={busy === a.id} onPress={() => pick(a)} onLongPress={() => forget(a)} />
      ))}
      {accounts.length < MAX_ACCOUNTS ? (
        <FadeIn index={others.length + 1}>
          <PressableScale onPress={add} scaleTo={0.98} style={[styles.rowCenter, { borderRadius: 22, padding: spacing.md, marginBottom: spacing.sm, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.faint }]}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="add" size={20} />
            </View>
            <Text style={[type.body, { marginLeft: spacing.md, flex: 1 }]}>Add another account</Text>
          </PressableScale>
        </FadeIn>
      ) : null}
      {others.length ? <Text style={[type.tiny, { marginTop: 2 }]}>Tap to switch. Press and hold to remove from this phone.</Text> : null}
    </View>
  );
}

/** Login screen: accounts still signed in on this phone, one tap to continue. */
export function SavedAccountsList({ onNeedsLogin }: { onNeedsLogin: (email: string) => void }) {
  const { accounts, switchAccount, forgetAccount } = useAuth();
  const [busy, setBusy] = useState<number | null>(null);
  if (!accounts.length) return null;

  const pick = async (a: SavedAccount) => {
    if (a.needsLogin || !a.tokens) return onNeedsLogin(a.email);
    setBusy(a.id);
    try {
      await switchAccount(a);
    } catch (e) {
      if (e instanceof SessionGone) onNeedsLogin(a.email);
      else Alert.alert("Couldn't continue", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={[styles.label, { marginBottom: spacing.sm }]}>On this phone</Text>
      {accounts.map((a, i) => (
        <AccountRow
          key={`${a.apiUrl}#${a.id}`}
          a={a}
          index={i}
          busy={busy === a.id}
          onPress={() => pick(a)}
          onLongPress={() =>
            Alert.alert(`Remove ${a.name}?`, 'Removes the account from this phone.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => forgetAccount(a).catch(() => {}) },
            ])
          }
        />
      ))}
      <Text style={[type.tiny, { textAlign: 'center', marginTop: spacing.sm }]}>or log in with another account</Text>
    </View>
  );
}
