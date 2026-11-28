import React, { useLayoutEffect, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { animalsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { Button, ErrorView, Loading, Screen, styles } from '../components/UI';
import { colors, radius, spacing, type } from '../theme';
import { fmtAge, fmtKg, SPECIES_EMOJI, titleCase } from '../utils/format';
import type { AnimalTab, ScreenProps } from '../navigation/types';
import { BreedingTab, HealthTab, MedicineTab, OverviewTab, PhotosTab, TimelineTab, WeightTab } from './animalTabs';

const TABS: AnimalTab[] = ['Overview', 'Timeline', 'Weight', 'Health', 'Medicine', 'Breeding', 'Photos'];

export default function AnimalDetailScreen({ route, navigation }: ScreenProps<'AnimalDetail'>) {
  const { animalId } = route.params;
  const [tab, setTab] = useState<AnimalTab>(route.params.tab || 'Overview');
  const q = useQuery({ queryKey: ['animal', animalId], queryFn: () => animalsApi.get(animalId) });

  useLayoutEffect(() => {
    navigation.setOptions({
      title: q.data?.animal.name || 'Animal',
      headerRight: () => (
        <Button small variant="ghost" title="Edit" onPress={() => navigation.navigate('AnimalForm', { animalId })} />
      ),
    });
  }, [navigation, q.data?.animal.name, animalId]);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { animal } = q.data;
  const female = animal.gender !== 'MALE';
  const tabs = female ? TABS : TABS.filter((t) => t !== 'Breeding');

  const body = {
    Overview: <OverviewTab detail={q.data} navigation={navigation} />,
    Timeline: <TimelineTab animalId={animalId} navigation={navigation} />,
    Weight: <WeightTab animal={animal} navigation={navigation} />,
    Health: <HealthTab animalId={animalId} navigation={navigation} />,
    Medicine: <MedicineTab animalId={animalId} navigation={navigation} />,
    Breeding: <BreedingTab animal={animal} navigation={navigation} />,
    Photos: <PhotosTab animal={animal} navigation={navigation} />,
  }[tab];

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch} style={{ padding: 0 }}>
      <View style={{ backgroundColor: colors.card, paddingBottom: spacing.md }}>
        {animal.profilePhotoUrl ? (
          <Image source={{ uri: animal.profilePhotoUrl }} style={{ width: '100%', height: 220, backgroundColor: colors.border }} />
        ) : (
          <View style={{ height: 140, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft }}>
            <Text style={{ fontSize: 72 }}>{SPECIES_EMOJI[animal.species]}</Text>
          </View>
        )}
        <View style={{ padding: spacing.lg, paddingBottom: 0 }}>
          <View style={styles.rowBetween}>
            <Text style={type.h1}>{animal.name}</Text>
            {animal.tagNumber ? <Text style={type.small}>#{animal.tagNumber}</Text> : null}
          </View>
          <Text style={type.small}>
            {titleCase(animal.species)}{animal.breed ? ` · ${animal.breed}` : ''} · {titleCase(animal.gender)} · {fmtAge(animal.ageMonths)} · {fmtKg(animal.currentWeightKg)}
          </Text>
          {animal.status !== 'ACTIVE' ? (
            <Text style={[type.small, { color: colors.danger, marginTop: 4 }]}>Status: {titleCase(animal.status)}</Text>
          ) : null}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.sm, marginTop: spacing.md }}>
          {tabs.map((t) => (
            <Pressable
              key={t}
              onPress={() => setTab(t)}
              style={{
                paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.pill,
                backgroundColor: tab === t ? colors.primary : colors.bg,
              }}
            >
              <Text style={{ color: tab === t ? colors.white : colors.text, fontWeight: '600', fontSize: 13 }}>{t}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <View style={{ padding: spacing.lg }}>{body}</View>
    </Screen>
  );
}

