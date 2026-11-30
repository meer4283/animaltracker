import React, { useEffect, useState } from 'react';
import { Alert, Share, Switch, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { adminApi, teamApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { AdminUser, Invitation, TeamRole } from '../api/types';
import {
  BackBar, Button, Card, Empty, ErrorView, FadeIn, Field, Loading, PressableScale, RichText, RichTitle, Screen, Section,
  SegmentTabs, Stat, styles,
} from '../components/UI';
import { RoleBadge, RolePicker, ROLE_INFO } from '../components/AuthInputs';
import Doodle from '../components/Doodle';
import { Icon } from '../components/Icon';
import { colors, radius, spacing, toneAt, toneStrong, type } from '../theme';
import { relative, titleCase } from '../utils/format';
import { validateEmail } from '../utils/validation';
import type { ScreenProps } from '../navigation/types';

const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

function Avatar({ name, index = 0, size = 46 }: { name: string; index?: number; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: toneStrong[toneAt(index)], alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontWeight: '700', fontSize: size * 0.36, color: colors.ink }}>{initials(name)}</Text>
    </View>
  );
}

const shareCode = (code: string, email: string, role: TeamRole, farm: string) =>
  Share.share({
    message: `You're invited to join ${farm} on Animal Tracker as ${ROLE_INFO[role].label}.\n\nInvite code: ${code}\n\nSign up or log in with ${email}, then open Profile → Team → Join with code.`,
  }).catch(() => {});

function useTeam() {
  return useQuery({ queryKey: ['team'], queryFn: teamApi.overview });
}

// ------------------------------------------------------------------ team overview
const TABS = ['Members', 'Invites', 'Shared'] as const;

export function TeamScreen({ navigation }: ScreenProps<'Team'>) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useTeam();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Members');
  const farm = user?.farmName || `${user?.name}'s farm`;

  const resend = useMutation({
    mutationFn: (inv: Invitation) => teamApi.resend(inv.id).then((r) => ({ ...r, inv })),
    onSuccess: ({ code, inv }) => {
      qc.invalidateQueries({ queryKey: ['team'] });
      Alert.alert('Invitation re-sent', `New code: ${code}\nThe old code no longer works.`, [
        { text: 'Share code', onPress: () => shareCode(code, inv.email, inv.role, farm) },
        { text: 'OK' },
      ]);
    },
    onError: (e) => Alert.alert('Could not resend', errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: number) => teamApi.revoke(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }),
    onError: (e) => Alert.alert('Could not revoke', errorMessage(e)),
  });
  const leave = useMutation({
    mutationFn: (id: number) => teamApi.leave(id),
    onSuccess: () => qc.invalidateQueries(),
    onError: (e) => Alert.alert('Could not leave', errorMessage(e)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const d = q.data!;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar onBack={() => navigation.goBack()} right={<Button small variant="outline" icon="key-outline" title="Join" onPress={() => navigation.navigate('JoinTeam', {})} />} />
      <FadeIn>
        <RichTitle text={'Your farm\n**team**'} size={36} />
        <Text style={[type.small, { marginTop: spacing.sm, marginBottom: spacing.xl }]}>Invite family, workers or your vet and choose what they can change.</Text>
      </FadeIn>
      <FadeIn index={1} style={[styles.row, { marginBottom: spacing.lg }]}>
        <Stat label="Members" value={String(d.members.length)} tone="lavender" />
        <Stat label="Pending" value={String(d.invitations.length)} tone="peach" />
        <Stat label="Joined" value={String(d.farms.length)} tone="lime" />
      </FadeIn>
      <FadeIn index={2}>
        <SegmentTabs options={TABS} value={tab} onChange={setTab} counts={{ Members: d.members.length, Invites: d.invitations.length, Shared: d.farms.length }} style={{ marginBottom: spacing.lg }} />
      </FadeIn>

      {tab === 'Members' ? (
        <Animated.View key="m" entering={FadeInDown.springify()} layout={LinearTransition.springify()}>
          <Card tone="lavender" index={0}>
            <View style={styles.row}>
              <Avatar name={user?.name || '?'} index={0} />
              <View style={{ flex: 1 }}>
                <Text style={type.h3}>{user?.name} (you)</Text>
                <Text style={type.tiny}>{user?.email}</Text>
              </View>
              <RoleBadge role="OWNER" />
            </View>
          </Card>
          {d.members.length === 0 ? (
            <Empty icon="people-outline" text="No team members yet. Invite someone to help manage your herd." />
          ) : (
            d.members.map((m, i) => (
              <Card key={m.id} index={i + 1} onPress={() => navigation.navigate('MemberDetail', { memberId: m.id })}>
                <View style={styles.row}>
                  <Avatar name={m.user.name} index={i + 1} />
                  <View style={{ flex: 1 }}>
                    <Text style={type.h3} numberOfLines={1}>{m.user.name}</Text>
                    <Text style={type.tiny} numberOfLines={1}>{m.user.email} · joined {relative(m.since)}</Text>
                  </View>
                  <RoleBadge role={m.role} />
                  <Icon name="chevron-forward" size={16} color={colors.muted} />
                </View>
              </Card>
            ))
          )}
        </Animated.View>
      ) : null}

      {tab === 'Invites' ? (
        <Animated.View key="i" entering={FadeInDown.springify()}>
          {d.invitations.length === 0 ? (
            <Empty icon="mail-open-outline" text="No pending invitations." />
          ) : (
            d.invitations.map((inv, i) => (
              <Animated.View key={inv.id} exiting={FadeOut} layout={LinearTransition.springify()}>
                <Card index={i} tone={inv.status === 'EXPIRED' ? 'pink' : 'white'}>
                  <View style={styles.rowBetween}>
                    <View style={[styles.rowCenter, { flex: 1 }]}>
                      <PulseDot expired={inv.status === 'EXPIRED'} />
                      <Text style={[type.h3, { marginLeft: spacing.sm, flex: 1 }]} numberOfLines={1}>{inv.email}</Text>
                    </View>
                    <RoleBadge role={inv.role} />
                  </View>
                  <Text style={[type.tiny, { marginTop: 6 }]}>
                    {inv.status === 'EXPIRED' ? 'Expired' : `Expires ${relative(inv.expiresAt)}`} · sent {relative(inv.createdAt)}
                  </Text>
                  <View style={[styles.row, { marginTop: spacing.md }]}>
                    <Button small icon="refresh" title="Resend" onPress={() => resend.mutate(inv)} loading={resend.isPending && resend.variables?.id === inv.id} />
                    <Button
                      small
                      variant="outline"
                      title="Revoke"
                      onPress={() =>
                        Alert.alert('Revoke invitation?', `${inv.email} won't be able to join with this code.`, [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Revoke', style: 'destructive', onPress: () => revoke.mutate(inv.id) },
                        ])
                      }
                    />
                  </View>
                </Card>
              </Animated.View>
            ))
          )}
        </Animated.View>
      ) : null}

      {tab === 'Shared' ? (
        <Animated.View key="s" entering={FadeInDown.springify()}>
          {d.farms.length === 0 ? (
            <Empty
              icon="home-outline"
              text="No farms are shared with you. Got an invite code?"
              action={<Button small title="Join with code" icon="key-outline" onPress={() => navigation.navigate('JoinTeam', {})} />}
            />
          ) : (
            d.farms.map((f, i) => (
              <Card key={f.id} index={i} tone={toneAt(i + 2)}>
                <View style={styles.row}>
                  <View style={[styles.iconCircle, { width: 46, height: 46, borderRadius: 23 }]}><Icon name="home-outline" size={20} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={type.h3}>{f.owner.farmName || `${f.owner.name}'s farm`}</Text>
                    <Text style={[type.tiny, { color: colors.text }]}>Owner {f.owner.name} · since {relative(f.since)}</Text>
                  </View>
                  <RoleBadge role={f.role} />
                </View>
                <View style={[styles.row, { marginTop: spacing.md }]}>
                  <Button small variant="outline" icon="paw-outline" title="View animals" onPress={() => navigation.navigate('Tabs')} />
                  <Button
                    small
                    variant="ghost"
                    title="Leave"
                    onPress={() =>
                      Alert.alert('Leave this farm?', `You'll lose access to ${f.owner.name}'s animals.`, [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Leave', style: 'destructive', onPress: () => leave.mutate(f.id) },
                      ])
                    }
                  />
                </View>
              </Card>
            ))
          )}
        </Animated.View>
      ) : null}

      <Button title="Invite member" icon="person-add-outline" onPress={() => navigation.navigate('InviteMember')} style={{ marginTop: spacing.lg }} />
    </Screen>
  );
}

function PulseDot({ expired }: { expired?: boolean }) {
  const v = useSharedValue(1);
  useEffect(() => {
    if (!expired) v.value = withRepeat(withSequence(withTiming(1.6, { duration: 700 }), withTiming(1, { duration: 700 })), -1);
  }, [expired, v]);
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: v.value }], opacity: 2 - v.value }));
  const c = expired ? colors.danger : colors.warning;
  return (
    <View style={{ width: 12, height: 12, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ position: 'absolute', width: 12, height: 12, borderRadius: 6, backgroundColor: c, opacity: 0.3 }, ring]} />
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c }} />
    </View>
  );
}

// ------------------------------------------------------------------ invite
export function InviteMemberScreen({ navigation }: ScreenProps<'InviteMember'>) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TeamRole>('EDITOR');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<{ code: string; email: string } | null>(null);
  const farm = user?.farmName || `${user?.name}'s farm`;

  const invite = useMutation({
    mutationFn: () => teamApi.invite(email.trim().toLowerCase(), role, message.trim() || undefined),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['team'] });
      setSent({ code: r.code, email: r.invitation.email });
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const submit = () => {
    const err = validateEmail(email) || (email.trim().toLowerCase() === user?.email ? "You can't invite yourself" : undefined);
    setError(err);
    if (!err) invite.mutate();
  };

  if (sent) {
    return (
      <Screen key="sent">
        <BackBar onBack={() => navigation.goBack()} />
        <Animated.View entering={ZoomIn.springify()} style={{ alignItems: 'center', marginTop: spacing.xl }}>
          <Doodle main="email-fast-outline" satellites={['account-plus-outline', 'key-variant', 'check-decagram-outline']} fill={colors.lavenderStrong} size={190} />
        </Animated.View>
        <FadeIn index={1}>
          <RichTitle text="Invitation **sent**" size={32} center />
          <RichText text={`We emailed **${sent.email}** an invite to join as **${ROLE_INFO[role].label}**. You can also share the code yourself.`} style={{ textAlign: 'center', marginTop: spacing.md }} />
        </FadeIn>
        <FadeIn index={2}>
          <View style={{ marginVertical: spacing.xl, paddingVertical: spacing.xl, borderRadius: radius.xl, backgroundColor: colors.lavender, alignItems: 'center' }}>
            <Text style={type.tiny}>INVITE CODE</Text>
            <Text selectable style={{ fontSize: 36, fontWeight: '800', letterSpacing: 6, marginTop: 6, color: colors.ink, fontVariant: ['tabular-nums'] }}>{sent.code}</Text>
            <Text style={[type.tiny, { marginTop: 6 }]}>Only works for {sent.email}</Text>
          </View>
        </FadeIn>
        <FadeIn index={3}>
          <Button title="Share code" icon="share-outline" onPress={() => shareCode(sent.code, sent.email, role, farm)} />
          <Button variant="outline" title="Invite someone else" onPress={() => { setSent(null); setEmail(''); setMessage(''); }} style={{ marginTop: spacing.md }} />
          <Button variant="ghost" title="Done" onPress={() => navigation.goBack()} style={{ marginTop: spacing.sm }} />
        </FadeIn>
      </Screen>
    );
  }

  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn>
        <RichTitle text={'Invite a\n**team member**'} size={34} />
        <Text style={[type.small, { marginTop: spacing.sm, marginBottom: spacing.xl }]}>They'll get an email with a code to join {farm}.</Text>
      </FadeIn>
      <FadeIn index={1}>
        <Field label="Email address" value={email} onChangeText={(v) => { setEmail(v); setError(undefined); }} error={error} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="worker@farm.com" />
      </FadeIn>
      <Section title="What can they do?">
        <RolePicker value={role} onChange={setRole} />
      </Section>
      <FadeIn index={5}>
        <Field label="Personal note (optional)" value={message} onChangeText={setMessage} multiline maxLength={500} placeholder="Hi! Please log the morning milk and doses." />
        <Button title="Send invitation" icon="paper-plane-outline" onPress={submit} loading={invite.isPending} />
      </FadeIn>
    </Screen>
  );
}

// ------------------------------------------------------------------ member detail
export function MemberDetailScreen({ navigation, route }: ScreenProps<'MemberDetail'>) {
  const qc = useQueryClient();
  const q = useTeam();
  const member = q.data?.members.find((m) => m.id === route.params.memberId);
  const [role, setRole] = useState<TeamRole | null>(null);
  const current = role ?? member?.role ?? 'VIEWER';

  const save = useMutation({
    mutationFn: () => teamApi.setRole(route.params.memberId, current),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['team'] });
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not update', errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => teamApi.removeMember(route.params.memberId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['team'] });
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not remove', errorMessage(e)),
  });

  if (q.isLoading) return <Loading />;
  if (!member) return <ErrorView message="Member not found" onRetry={() => navigation.goBack()} />;
  const changed = current !== member.role;

  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn style={{ alignItems: 'center', marginBottom: spacing.xl }}>
        <Animated.View entering={ZoomIn.springify()}>
          <Avatar name={member.user.name} index={member.id} size={88} />
        </Animated.View>
        <Text style={[type.h1, { marginTop: spacing.md }]}>{member.user.name}</Text>
        <Text style={type.small}>{member.user.email}</Text>
        <Text style={[type.tiny, { marginTop: 4 }]}>Member since {relative(member.since)}</Text>
      </FadeIn>
      <Section title="Role">
        <RolePicker value={current} onChange={setRole} />
      </Section>
      <Button title={changed ? `Change to ${ROLE_INFO[current].label}` : 'No changes'} icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={!changed} />
      <Button
        variant="ghost"
        icon="person-remove-outline"
        title="Remove from team"
        style={{ marginTop: spacing.md }}
        onPress={() =>
          Alert.alert(`Remove ${member.user.name}?`, 'They lose access to all your animals right away. Records they added stay.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => remove.mutate() },
          ])
        }
      />
    </Screen>
  );
}

// ------------------------------------------------------------------ join
const formatCode = (v: string) => {
  const raw = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
};

export function JoinTeamScreen({ navigation, route }: ScreenProps<'JoinTeam'>) {
  const qc = useQueryClient();
  const { user, refreshUser } = useAuth();
  const [code, setCode] = useState(formatCode(route.params?.code || ''));
  const [error, setError] = useState<string>();
  const [joined, setJoined] = useState<{ farm: string; role: TeamRole } | null>(null);
  const incoming = useQuery({ queryKey: ['team', 'incoming'], queryFn: teamApi.incoming });

  const done = async (r: { owner: { name: string; farmName?: string | null }; role: TeamRole }) => {
    qc.invalidateQueries();
    await refreshUser();
    setJoined({ farm: r.owner.farmName || `${r.owner.name}'s farm`, role: r.role });
  };
  const join = useMutation({
    mutationFn: () => teamApi.acceptCode(code),
    onSuccess: done,
    onError: (e) => setError(errorMessage(e)),
  });
  const accept = useMutation({ mutationFn: (id: number) => teamApi.accept(id), onSuccess: done, onError: (e) => Alert.alert('Could not join', errorMessage(e)) });
  const decline = useMutation({
    mutationFn: (id: number) => teamApi.decline(id),
    onSuccess: () => incoming.refetch(),
    onError: (e) => Alert.alert('Error', errorMessage(e)),
  });

  if (joined) {
    return (
      <Screen>
        <BackBar onBack={() => navigation.goBack()} />
        <Animated.View entering={ZoomIn.springify()} style={{ alignItems: 'center', marginTop: spacing.xxl }}>
          <Doodle main="home-heart" satellites={['cow', 'account-group-outline', 'check-decagram-outline']} fill={colors.limeStrong} size={200} />
        </Animated.View>
        <FadeIn index={1}>
          <RichTitle text={`Welcome to\n**${joined.farm}**`} size={32} center />
          <View style={{ alignItems: 'center', marginTop: spacing.md }}><RoleBadge role={joined.role} /></View>
          <Text style={[type.small, { textAlign: 'center', marginTop: spacing.md }]}>{ROLE_INFO[joined.role].blurb}. Their animals now show in your Animals tab.</Text>
          <Button title="See animals" iconRight="arrow-forward" onPress={() => navigation.navigate('Tabs')} style={{ marginTop: spacing.xl }} />
        </FadeIn>
      </Screen>
    );
  }

  return (
    <Screen bottomInset={40} refreshing={incoming.isRefetching} onRefresh={incoming.refetch}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn>
        <RichTitle text={'Join a\n**farm team**'} size={34} />
        <Text style={[type.small, { marginTop: spacing.sm, marginBottom: spacing.xl }]}>Enter the 8-character code from your invitation email. It only works for {user?.email}.</Text>
      </FadeIn>
      <FadeIn index={1}>
        <Field
          label="Invite code"
          value={code}
          onChangeText={(v) => { setCode(formatCode(v)); setError(undefined); }}
          error={error}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="K7Q2-M9XD"
          style={{ fontSize: 22, letterSpacing: 4, fontWeight: '700', textAlign: 'center' }}
          maxLength={9}
        />
        <Button title="Join farm" icon="enter-outline" onPress={() => join.mutate()} loading={join.isPending} disabled={code.replace('-', '').length < 8} />
      </FadeIn>

      <Section title="Invitations for you">
        {incoming.data?.requiresVerification ? (
          <Card tone="peach">
            <Text style={type.h3}>Verify your email to see invites</Text>
            <Text style={[type.small, { color: colors.text, marginVertical: spacing.sm }]}>Or just enter the code above. That works too.</Text>
            <Button small title="Verify email" icon="mail-outline" onPress={() => navigation.navigate('VerifyEmail')} style={{ alignSelf: 'flex-start' }} />
          </Card>
        ) : incoming.data?.items.length ? (
          incoming.data.items.map((inv, i) => (
            <Card key={inv.id} index={i} tone={toneAt(i)}>
              <View style={styles.rowBetween}>
                <Text style={[type.h3, { flex: 1 }]}>{inv.owner?.farmName || `${inv.owner?.name}'s farm`}</Text>
                <RoleBadge role={inv.role} />
              </View>
              <Text style={[type.tiny, { color: colors.text, marginTop: 4 }]}>From {inv.invitedBy?.name || inv.owner?.name} · expires {relative(inv.expiresAt)}</Text>
              {inv.message ? <Text style={[type.small, { color: colors.text, marginTop: spacing.sm, fontStyle: 'italic' }]}>“{inv.message}”</Text> : null}
              <View style={[styles.row, { marginTop: spacing.md }]}>
                <Button small icon="checkmark" title="Accept" onPress={() => accept.mutate(inv.id)} loading={accept.isPending && accept.variables === inv.id} />
                <Button small variant="outline" title="Decline" onPress={() => decline.mutate(inv.id)} />
              </View>
            </Card>
          ))
        ) : (
          <Empty icon="mail-open-outline" text="No invitations right now." />
        )}
      </Section>
    </Screen>
  );
}

// ------------------------------------------------------------------ admin: user management
const STATUS = ['ALL', 'ACTIVE', 'INACTIVE'] as const;
const ROLES = ['OWNER', 'VET', 'ADMIN'] as const;

export function AdminUsersScreen({ navigation }: ScreenProps<'AdminUsers'>) {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<(typeof STATUS)[number]>('ALL');
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const stats = useQuery({ queryKey: ['admin', 'stats'], queryFn: adminApi.stats });
  const list = useQuery({ queryKey: ['admin', 'users', q, status], queryFn: () => adminApi.users({ q: q || undefined, status }) });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: { role?: string; isActive?: boolean } }) => adminApi.update(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }),
    onError: (e) => Alert.alert('Could not update', errorMessage(e)),
  });

  const changeRole = (u: AdminUser) =>
    Alert.alert(`Role for ${u.name}`, 'They will be signed out so the new role applies.', [
      ...ROLES.filter((r) => r !== u.role).map((r) => ({ text: titleCase(r), onPress: () => update.mutate({ id: u.id, body: { role: r } }) })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  const toggleActive = (u: AdminUser, v: boolean) => {
    if (!v) {
      Alert.alert(`Deactivate ${u.name}?`, 'They are signed out and cannot log in until reactivated.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Deactivate', style: 'destructive', onPress: () => update.mutate({ id: u.id, body: { isActive: false } }) },
      ]);
    } else update.mutate({ id: u.id, body: { isActive: true } });
  };

  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => { list.refetch(); stats.refetch(); }}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn>
        <RichTitle text={'User\n**management**'} size={36} />
      </FadeIn>
      {stats.data ? (
        <FadeIn index={1}>
          <View style={[styles.row, { marginTop: spacing.lg }]}>
            <Stat label="Users" value={String(stats.data.users)} hint={`+${stats.data.newThisWeek} this week`} tone="lavender" />
            <Stat label="Active" value={String(stats.data.active)} hint={`${stats.data.verified} verified`} tone="lime" />
          </View>
          <View style={[styles.row, { marginTop: spacing.md, marginBottom: spacing.lg }]}>
            <Stat label="Animals" value={String(stats.data.animals)} tone="peach" />
            <Stat label="Team links" value={String(stats.data.teamMemberships)} tone="sky" />
          </View>
        </FadeIn>
      ) : null}
      <FadeIn index={2}>
        <Field label="Search" value={search} onChangeText={setSearch} placeholder="Name, email or farm" autoCapitalize="none" />
        <SegmentTabs options={STATUS} value={status} onChange={setStatus} labels={{ ALL: 'All', ACTIVE: 'Active', INACTIVE: 'Inactive' }} style={{ marginBottom: spacing.lg }} />
      </FadeIn>
      {list.isLoading ? <Loading /> : null}
      {list.data?.items.map((u, i) => (
        <Animated.View key={u.id} layout={LinearTransition.springify()}>
          <Card index={i} style={{ opacity: u.isActive ? 1 : 0.6 }}>
            <View style={styles.row}>
              <Avatar name={u.name} index={u.id} />
              <View style={{ flex: 1 }}>
                <View style={styles.rowCenter}>
                  <Text style={[type.h3, { flexShrink: 1 }]} numberOfLines={1}>{u.name}</Text>
                  {u.emailVerified ? <Icon name="checkmark-circle" size={14} color={colors.success} style={{ marginLeft: 4 }} /> : null}
                </View>
                <Text style={type.tiny} numberOfLines={1}>{u.email}</Text>
                <Text style={type.tiny}>
                  {u.counts?.animals ?? 0} animals · {u.counts?.members ?? 0} members · {u.lastLoginAt ? `seen ${relative(u.lastLoginAt)}` : 'never logged in'}
                </Text>
              </View>
              <Switch value={u.isActive} disabled={u.id === me?.id} onValueChange={(v) => toggleActive(u, v)} trackColor={{ true: colors.ink, false: colors.border }} />
            </View>
            <View style={[styles.row, { marginTop: spacing.md }]}>
              <PressableScale onPress={() => (u.id === me?.id ? null : changeRole(u))} style={[styles.rowCenter, { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: u.role === 'ADMIN' ? colors.ink : colors.soft }]}>
                <Icon name={u.role === 'ADMIN' ? 'shield' : u.role === 'VET' ? 'medkit-outline' : 'person-outline'} size={13} color={u.role === 'ADMIN' ? colors.white : colors.ink} />
                <Text style={[type.tiny, { marginLeft: 4, fontWeight: '700', color: u.role === 'ADMIN' ? colors.white : colors.ink }]}>{titleCase(u.role)}</Text>
                {u.id !== me?.id ? <Icon name="chevron-down" size={12} color={u.role === 'ADMIN' ? colors.white : colors.ink} style={{ marginLeft: 2 }} /> : null}
              </PressableScale>
              {u.farmName ? <Text style={[type.tiny, { flex: 1 }]} numberOfLines={1}>{u.farmName}</Text> : null}
            </View>
          </Card>
        </Animated.View>
      ))}
      {list.data && !list.data.items.length ? <Empty icon="search-outline" text="No users match." /> : null}
    </Screen>
  );
}
