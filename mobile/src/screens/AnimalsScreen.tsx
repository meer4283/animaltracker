import React, { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { animalsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { AnimalAvatar, Badge, Card, Chips, Empty, ErrorView, Loading, styles } from '../components/UI';
import { colors, radius, spacing, type } from '../theme';
import { fmtAge, fmtKg, titleCase } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

const STATUSES = ['ACTIVE', 'SOLD', 'DECEASED', 'ALL'] as const;

export default function AnimalsScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('ACTIVE');
  const query = useQuery({ queryKey: ['animals', q, status], queryFn: () => animalsApi.list({ q: q || undefined, status }) });

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.lg, paddingBottom: 0 }}>
        <TextInput
          placeholder="Search name, tag or breed"
          placeholderTextColor={colors.muted}
          value={q}
          onChangeText={setQ}
          style={[styles.input, { marginBottom: spacing.md }]}
        />
        <Chips options={STATUSES} value={status} onChange={setStatus} />
      </View>
      {query.isLoading ? (
        <Loading />
      ) : query.error ? (
        <ErrorView message={errorMessage(query.error)} onRetry={query.refetch} />
      ) : (
        <FlatList
          data={query.data?.items}
          keyExtractor={(a) => String(a.id)}
          contentContainerStyle={{ padding: spacing.lg, paddingTop: 0, paddingBottom: 96 }}
          refreshing={query.isRefetching}
          onRefresh={query.refetch}
          ListEmptyComponent={<Empty text="No animals here yet. Tap + to add one." />}
          renderItem={({ item: a }) => (
            <Card onPress={() => nav.navigate('AnimalDetail', { animalId: a.id })}>
              <View style={styles.row}>
                <AnimalAvatar url={a.profilePhotoUrl} species={a.species} size={56} />
                <View style={{ flex: 1 }}>
                  <View style={styles.rowBetween}>
                    <Text style={type.h3}>{a.name}</Text>
                    {a.tagNumber ? <Text style={type.small}>#{a.tagNumber}</Text> : null}
                  </View>
                  <Text style={type.small}>
                    {titleCase(a.species)}{a.breed ? ` · ${a.breed}` : ''} · {titleCase(a.gender)} · {fmtAge(a.ageMonths)}
                  </Text>
                  <View style={[styles.row, { marginTop: 6, gap: spacing.sm }]}>
                    <Badge text={fmtKg(a.currentWeightKg)} />
                    {a._count?.medications ? <Badge text={`${a._count.medications} on medicine`} color={colors.warning} /> : null}
                    {a.status !== 'ACTIVE' ? <Badge text={a.status} color={colors.muted} /> : null}
                  </View>
                </View>
              </View>
            </Card>
          )}
        />
      )}
      <Pressable
        onPress={() => nav.navigate('AnimalForm', {})}
        style={{
          position: 'absolute', right: 20, bottom: 24, width: 60, height: 60, borderRadius: radius.pill,
          backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', elevation: 4,
          shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 3 },
        }}
      >
        <Text style={{ color: colors.white, fontSize: 30, marginTop: -2 }}>+</Text>
      </Pressable>
    </View>
  );
}
