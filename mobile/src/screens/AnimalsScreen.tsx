import React, { useState } from 'react';
import { FlatList, ScrollView, Text, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp, ZoomIn } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { alertsApi, animalsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { Animal } from '../api/types';
import {
  AnimalAvatar, Badge, Button, Card, DotGrid, Empty, ErrorView, IconButton, Loading, PressableScale, RichTitle,
  SegmentTabs, Stamp, TopBar, styles,
} from '../components/UI';
import { Icon, MIcon } from '../components/Icon';
import { colors, spacing, toneAt, type } from '../theme';
import { fmtAge, titleCase } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';
import { FlocksPanel } from './FlockScreens';

const STATUSES = ['ALL', 'ACTIVE', 'SOLD', 'DECEASED'] as const;

function AnimalCard({ a, index, onPress }: { a: Animal; index: number; onPress: () => void }) {
  const tone = toneAt(index);
  return (
    <Card tone={tone} index={index} onPress={onPress}>
      <View style={[styles.row, { alignItems: 'flex-start' }]}>
        {/* stacked avatar circles, like the reference's app-icon stack */}
        <View style={{ width: 58 }}>
          <AnimalAvatar url={a.profilePhotoUrl} species={a.species} size={56} />
          <View style={{ marginTop: -10, marginLeft: 6, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border }}>
            <MIcon name={a.gender === 'FEMALE' ? 'gender-female' : a.gender === 'MALE' ? 'gender-male' : 'help'} size={20} />
          </View>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[type.h2, { fontSize: 21 }]} numberOfLines={2}>{a.name}</Text>
          <Text style={[type.small, { marginTop: 4 }]} numberOfLines={2}>
            {titleCase(a.species)}{a.breed ? ` · ${a.breed}` : ''} · {fmtAge(a.ageMonths)}{a.tagNumber ? ` · #${a.tagNumber}` : ''}
          </Text>
          <View style={[styles.rowCenter, { gap: 6, marginTop: spacing.sm, flexWrap: 'wrap' }]}>
            {a._count?.medications ? <Badge text={`${a._count.medications} on medicine`} color={colors.warning} /> : null}
            {a.status !== 'ACTIVE' ? <Badge text={titleCase(a.status)} color={colors.muted} /> : null}
            {a.shared && a.access ? (
              <View style={[styles.rowCenter, { backgroundColor: colors.white, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 }]}>
                <Icon name={a.access.permissions.includes('edit') ? 'people-outline' : 'eye-outline'} size={11} />
                <Text style={[type.tiny, { marginLeft: 4, color: colors.ink, fontWeight: '700' }]} numberOfLines={1}>
                  {a.owner?.farmName || a.owner?.name} · {titleCase(a.access.role)}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
      <View style={[styles.rowBetween, { marginTop: spacing.lg }]}>
        <Stamp top="Weight" bottom={a.currentWeightKg ? `${Math.round(a.currentWeightKg)} kg` : '—'} />
        <PressableScale onPress={onPress} style={[styles.rowCenter, { backgroundColor: colors.white, borderRadius: 999, paddingHorizontal: 22, height: 46 }]}>
          <Text style={[type.body, { fontWeight: '600', marginRight: 8 }]}>Open</Text>
          <Icon name="play-outline" size={15} />
        </PressableScale>
      </View>
    </Card>
  );
}

export default function AnimalsScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('ACTIVE');
  // Individual animals, or birds kept as flocks.
  const [view, setView] = useState<'ANIMALS' | 'FLOCKS'>('ANIMALS');
  const flocks = view === 'FLOCKS';
  const query = useQuery({ queryKey: ['animals', q, status], queryFn: () => animalsApi.list({ q: q || undefined, status }) });
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: alertsApi.dashboard });
  const byStatus = dash.data?.totals.byStatus || {};
  const counts = {
    ALL: Object.values(byStatus).reduce((s, n) => s + n, 0),
    ACTIVE: byStatus.ACTIVE || 0,
    SOLD: byStatus.SOLD || 0,
    DECEASED: byStatus.DECEASED || 0,
  };

  const header = (
    <View>
      <TopBar
        left={<IconButton icon="menu" variant="dark" onPress={() => nav.navigate('Tabs', { screen: 'Profile' } as never)} />}
        right={<IconButton icon={searching ? 'close' : 'search'} variant="soft" onPress={() => { setSearching((s) => !s); setQ(''); }} accessibilityLabel="Search" />}
      />
      <Animated.View entering={FadeInDown.springify()}>
        <RichTitle text={'Track **Every Animal**\nwith **Records** that\nmatter'} size={32} />
      </Animated.View>
      {searching ? (
        <Animated.View entering={FadeInDown.springify()} exiting={FadeOutUp} style={[styles.inputWrap, styles.rowCenter, { marginTop: spacing.lg, paddingHorizontal: spacing.lg, backgroundColor: colors.card, borderColor: colors.border }]}>
          <Icon name="search" size={18} color={colors.muted} />
          <TextInput
            autoFocus
            placeholder="Name, tag or breed"
            placeholderTextColor={colors.faint}
            value={q}
            onChangeText={setQ}
            style={[styles.input, { flex: 1 }]}
          />
        </Animated.View>
      ) : null}
      <View style={{ marginTop: spacing.lg }}>
        <SegmentTabs options={['ANIMALS', 'FLOCKS'] as const} value={view} onChange={setView} labels={{ ANIMALS: 'Animals', FLOCKS: 'Flocks & birds' }} />
      </View>
      {!flocks ? (
        <View style={{ marginTop: spacing.md, marginBottom: spacing.lg }}>
          <SegmentTabs options={STATUSES} value={status} onChange={setStatus} counts={counts} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <DotGrid />
      {flocks ? (
        // Its own scroll view: content inside a FlatList header isn't reliably tappable on iOS.
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: 140 + insets.bottom }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
          {header}
          <View style={{ marginTop: spacing.lg }}>
            <FlocksPanel />
          </View>
        </ScrollView>
      ) : query.error ? (
        <ErrorView message={errorMessage(query.error)} onRetry={query.refetch} />
      ) : (
        <FlatList
          data={query.isLoading ? [] : query.data?.items}
          keyExtractor={(a) => String(a.id)}
          ListHeaderComponent={header}
          contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: 140 + insets.bottom }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          refreshing={query.isRefetching}
          onRefresh={query.refetch}
          ListEmptyComponent={query.isLoading ? <Loading /> : <Empty icon="paw-outline" text="No animals here yet." action={<Button title="Add animal" icon="add" onPress={() => nav.navigate('AnimalForm', {})} />} />}
          renderItem={({ item, index }) => <AnimalCard a={item} index={index} onPress={() => nav.navigate('AnimalDetail', { animalId: item.id })} />}
        />
      )}
      <Animated.View entering={ZoomIn.delay(300).springify()} style={{ position: 'absolute', right: 20, bottom: insets.bottom + 84 }}>
        <PressableScale
          onPress={() => (flocks ? nav.navigate('FlockForm', undefined) : nav.navigate('AnimalForm', {}))}
          accessibilityLabel={flocks ? 'Add a flock' : 'Add an animal'}
          scaleTo={0.88}
          style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6 }}
        >
          <Icon name="add" size={28} color={colors.white} />
        </PressableScale>
      </Animated.View>
    </View>
  );
}

