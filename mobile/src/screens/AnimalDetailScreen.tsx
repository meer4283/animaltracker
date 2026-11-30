import { mediaUri } from '../config';
import React, { useState } from 'react';
import { Image, Text, View } from 'react-native';
import Animated, { Extrapolation, FadeIn as RFadeIn, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { animalsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { Badge, DotGrid, ErrorView, IconButton, Loading, SegmentTabs, styles } from '../components/UI';
import Doodle from '../components/Doodle';
import { SPECIES_ICON } from '../components/Icon';
import { colors, spacing, Tone, toneStrong, type } from '../theme';
import { fmtAge, fmtKg, titleCase } from '../utils/format';
import type { AnimalTab, ScreenProps } from '../navigation/types';
import { SharedBanner } from '../components/Access';
import { AssistantTab } from './AnimalAssistant';
import { BreedingTab, HealthTab, MedicineTab, OverviewTab, PhotosTab, TimelineTab, WeightTab } from './animalTabs';

const TABS: AnimalTab[] = ['Overview', 'Assistant', 'Timeline', 'Weight', 'Health', 'Medicine', 'Breeding', 'Photos'];
const SPECIES_TONE: Record<string, Tone> = { COW: 'pink', BUFFALO: 'sky', GOAT: 'lime', SHEEP: 'lavender', HORSE: 'peach', DOG: 'peach', CAT: 'lavender' };
const HERO = 300;

export default function AnimalDetailScreen({ route, navigation }: ScreenProps<'AnimalDetail'>) {
  const { animalId } = route.params;
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<AnimalTab>(route.params.tab || 'Overview');
  const q = useQuery({ queryKey: ['animal', animalId], queryFn: () => animalsApi.get(animalId) });
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });

  // Parallax hero: image drifts slower than content and fades; pulls stretch it.
  const heroStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(scrollY.value, [-HERO, 0, HERO], [-HERO / 2, 0, HERO * 0.45], Extrapolation.CLAMP) },
      { scale: interpolate(scrollY.value, [-HERO, 0], [1.6, 1], Extrapolation.CLAMP) },
    ],
    opacity: interpolate(scrollY.value, [0, HERO * 0.8], [1, 0.2], Extrapolation.CLAMP),
  }));
  const barTitle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [HERO * 0.55, HERO * 0.8], [0, 1], Extrapolation.CLAMP) }));

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { animal } = q.data;
  const tone = SPECIES_TONE[animal.species] || 'mint';
  const tabs = animal.gender !== 'MALE' ? TABS : TABS.filter((t) => t !== 'Breeding');

  const body = {
    Overview: <OverviewTab detail={q.data} navigation={navigation} />,
    Assistant: <AssistantTab animalId={animalId} animalName={animal.name} navigation={navigation} />,
    Timeline: <TimelineTab animalId={animalId} navigation={navigation} />,
    Weight: <WeightTab animal={animal} navigation={navigation} />,
    Health: <HealthTab animalId={animalId} navigation={navigation} />,
    Medicine: <MedicineTab animalId={animalId} navigation={navigation} />,
    Breeding: <BreedingTab animal={animal} navigation={navigation} />,
    Photos: <PhotosTab animal={animal} navigation={navigation} />,
  }[tab];

  return (
    <View style={styles.screen}>
      <DotGrid />
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 60 + insets.bottom }}>
        <Animated.View style={[{ height: HERO + insets.top, backgroundColor: colors[tone] as string, overflow: 'hidden', borderBottomLeftRadius: 36, borderBottomRightRadius: 36 }]}>
          <Animated.View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: insets.top }, heroStyle]}>
            {animal.profilePhotoUrl ? (
              <Image source={{ uri: mediaUri(animal.profilePhotoUrl) }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
            ) : (
              <Doodle main={SPECIES_ICON[animal.species]} satellites={['scale-bathroom', 'stethoscope', 'pill']} fill={toneStrong[tone]} size={210} />
            )}
          </Animated.View>
        </Animated.View>

        <View style={{ padding: 20 }}>
          <Animated.View entering={RFadeIn.delay(100)}>
            <View style={styles.rowBetween}>
              <Text style={[type.display, { flex: 1 }]} numberOfLines={2}>{animal.name}</Text>
              {animal.tagNumber ? <Badge text={`#${animal.tagNumber}`} /> : null}
            </View>
            <Text style={[type.body, { color: colors.muted, marginTop: 6 }]}>
              {titleCase(animal.species)}{animal.breed ? ` · ${animal.breed}` : ''} · {titleCase(animal.gender)} · {fmtAge(animal.ageMonths)} · {fmtKg(animal.currentWeightKg)}
            </Text>
            {animal.status !== 'ACTIVE' ? <View style={{ marginTop: 8 }}><Badge text={titleCase(animal.status)} color={colors.danger} light /></View> : null}
          </Animated.View>
          <View style={{ marginTop: spacing.lg }}><SharedBanner animalId={animalId} /></View>
          <View style={{ marginBottom: spacing.lg }}>
            <SegmentTabs options={tabs} value={tab} onChange={setTab} labels={Object.fromEntries(tabs.map((t) => [t, t === 'Assistant' ? '✦ AI' : t]))} />
          </View>
          <Animated.View key={tab} entering={RFadeIn.duration(250)}>{body}</Animated.View>
        </View>
      </Animated.ScrollView>

      {/* Floating bar: buttons stay put, the name fades in once the hero scrolls away */}
      <View style={[styles.rowBetween, { position: 'absolute', top: insets.top + 6, left: 16, right: 16 }]}>
        <IconButton icon="chevron-back" variant="dark" onPress={() => navigation.goBack()} accessibilityLabel="Back" />
        <Animated.View style={[{ backgroundColor: colors.card, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10 }, barTitle]}>
          <Text style={type.h3}>{animal.name}</Text>
        </Animated.View>
        <View style={[styles.rowCenter, { gap: 8 }]}>
          <IconButton icon="sparkles-outline" onPress={() => navigation.navigate('Chat', { expert: 'GENERAL_VET', animalId })} accessibilityLabel="Ask AI vet" />
          {animal.access?.permissions.includes('edit') !== false ? (
            <IconButton icon="create-outline" onPress={() => navigation.navigate('AnimalForm', { animalId })} accessibilityLabel="Edit" />
          ) : null}
        </View>
      </View>
    </View>
  );
}
