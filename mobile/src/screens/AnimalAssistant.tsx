import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import Animated, { FadeIn as RFadeIn, FadeInDown, LinearTransition, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { AiProviderKey, AnimalBrief, BriefLevel } from '../api/types';
import { Button, Card, ErrorView, Loading, PressableScale, styles } from '../components/UI';
import { Icon, IonName } from '../components/Icon';
import { useAiProvider, ProviderTag } from '../components/ProviderSwitch';
import { colors, radius, spacing, type } from '../theme';
import { relative } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const STATUS = {
  GOOD: { label: 'All good', tone: 'lime' as const, icon: 'happy-outline' as IonName, color: colors.success },
  WATCH: { label: 'Keep an eye', tone: 'peach' as const, icon: 'eye-outline' as IonName, color: '#B7791F' },
  ACTION: { label: 'Needs you today', tone: 'pink' as const, icon: 'hand-left-outline' as IonName, color: colors.danger },
};
const LEVEL_COLOR: Record<BriefLevel, { fg: string; bg: string; label: string }> = {
  ACTION: { fg: colors.danger, bg: colors.dangerSoft, label: 'Today' },
  WATCH: { fg: '#B7791F', bg: '#FCF1D9', label: 'Watch' },
  INFO: { fg: colors.muted, bg: colors.soft, label: 'Info' },
};

/** Types the headline in, letter by letter. */
function Typewriter({ text, style }: { text: string; style?: object }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const step = Math.max(1, Math.round(text.length / 60));
    const t = setInterval(() => setN((x) => (x >= text.length ? (clearInterval(t), x) : x + step)), 18);
    return () => clearInterval(t);
  }, [text]);
  return <Text style={style}>{text.slice(0, n)}</Text>;
}

/** Breathing orb next to the assistant's name. */
function Orb({ color }: { color: string }) {
  const s = useSharedValue(1);
  useEffect(() => {
    s.value = withRepeat(withSequence(withTiming(1.25, { duration: 1100 }), withTiming(1, { duration: 1100 })), -1);
  }, [s]);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }], opacity: 2.1 - s.value * 1.2 }));
  return (
    <View style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ position: 'absolute', width: 44, height: 44, borderRadius: 22, backgroundColor: color, opacity: 0.35 }, a]} />
      <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="sparkles" size={16} color={colors.white} />
      </View>
    </View>
  );
}

function PriorityRow({ p, i }: { p: AnimalBrief['priorities'][number]; i: number }) {
  const lc = LEVEL_COLOR[p.level];
  return (
    <Animated.View entering={FadeInDown.delay(150 + i * 70).springify()} layout={LinearTransition.springify()}>
      <View style={[styles.rowCenter, { alignItems: 'flex-start', backgroundColor: colors.card, borderRadius: 20, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
        <View style={[styles.iconCircle, { backgroundColor: lc.bg }]}>
          <Icon name={(p.icon as IonName) || 'ellipse-outline'} size={18} color={p.level === 'INFO' ? colors.ink : lc.fg} />
        </View>
        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <View style={styles.rowBetween}>
            <Text style={[type.h3, { flex: 1, fontSize: 16 }]}>{p.title}</Text>
            <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: lc.bg }}>
              <Text style={[type.tiny, { color: lc.fg, fontWeight: '700' }]}>{lc.label}</Text>
            </View>
          </View>
          <Text style={[type.small, { color: colors.text, marginTop: 2 }]}>{p.detail}</Text>
        </View>
      </View>
    </Animated.View>
  );
}

export function AssistantTab({ animalId, animalName, navigation }: { animalId: number; animalName: string; navigation: Nav }) {
  const qc = useQueryClient();
  const { provider } = useAiProvider();
  const q = useQuery({ queryKey: ['assistant', animalId], queryFn: () => aiApi.assistant(animalId) });
  const experts = useQuery({ queryKey: ['experts'], queryFn: aiApi.experts, staleTime: 5 * 60_000 });
  const voiceEnabled = !!experts.data?.voice;
  const gen = useMutation({
    mutationFn: (refresh: boolean) => aiApi.brief(animalId, provider, refresh),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assistant', animalId] }),
    onError: (e) => Alert.alert('AI brief', errorMessage(e)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { brief, aiBrief, aiEnabled, conversation } = q.data;
  const shown = aiBrief ?? brief;
  const st = STATUS[shown.status];
  const questions = (aiBrief?.suggestedQuestions?.length ? aiBrief.suggestedQuestions : brief.suggestedQuestions).slice(0, 5);
  const ask = (initialMessage?: string, voice = false) =>
    navigation.navigate('Chat', conversation && !initialMessage
      ? { conversationId: conversation.id, expert: 'CARETAKER', animalId, title: `${animalName}'s assistant`, voice }
      : { expert: 'CARETAKER', animalId, initialMessage, title: `${animalName}'s assistant`, voice });

  return (
    <View>
      {/* Status hero */}
      <Card tone={st.tone}>
        <View style={styles.rowBetween}>
          <View style={styles.rowCenter}>
            <Orb color={st.color} />
            <View style={{ marginLeft: spacing.sm }}>
              <Text style={type.h3}>{animalName}'s assistant</Text>
              <Text style={type.tiny}>{aiBrief ? 'AI brief for today' : 'Smart summary from records'}</Text>
            </View>
          </View>
          <View style={[styles.rowCenter, { backgroundColor: colors.white, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill }]}>
            <Icon name={st.icon} size={13} color={st.color} />
            <Text style={[type.tiny, { marginLeft: 4, fontWeight: '700', color: st.color }]}>{st.label}</Text>
          </View>
        </View>
        <Typewriter text={shown.headline} style={[type.h2, { marginTop: spacing.lg, fontSize: 21, lineHeight: 27 }]} />
        {aiBrief?.summary ? <Animated.Text entering={RFadeIn.delay(500)} style={[type.small, { color: colors.text, marginTop: spacing.sm }]}>{aiBrief.summary}</Animated.Text> : null}
        {shown.weatherNote ? (
          <View style={[styles.rowCenter, { marginTop: spacing.md, alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.7)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 }]}>
            <Icon name="partly-sunny-outline" size={13} />
            <Text style={[type.tiny, { marginLeft: 5, color: colors.ink, flexShrink: 1 }]}>{shown.weatherNote}</Text>
          </View>
        ) : null}
        {aiBrief?.provider ? <View style={{ marginTop: spacing.sm }}><ProviderTag provider={aiBrief.provider as AiProviderKey} model={aiBrief.model} /></View> : null}
      </Card>

      {/* Priorities */}
      <Text style={[type.h3, { marginTop: spacing.md, marginBottom: spacing.sm }]}>Priorities</Text>
      {shown.priorities.length ? shown.priorities.map((p, i) => <PriorityRow key={`${p.title}-${i}`} p={p} i={i} />) : (
        <Text style={[type.small, { marginBottom: spacing.md }]}>Nothing to flag. Keep logging weights and health checks.</Text>
      )}

      {aiBrief?.todayActions?.length ? (
        <Card tone="lavender">
          <Text style={type.h3}>Today</Text>
          {aiBrief.todayActions.map((t) => <Text key={t} style={[type.small, { color: colors.text, marginTop: 6 }]}>☐  {t}</Text>)}
        </Card>
      ) : null}
      {aiBrief?.watchFor?.length ? (
        <Card>
          <Text style={type.h3}>Watch for</Text>
          {aiBrief.watchFor.map((t) => <Text key={t} style={[type.small, { color: colors.text, marginTop: 6 }]}>• {t}</Text>)}
        </Card>
      ) : null}

      {/* AI brief action */}
      {aiEnabled ? (
        <Button
          variant={aiBrief ? 'outline' : 'primary'}
          icon="sparkles-outline"
          title={gen.isPending ? 'Reading the records…' : aiBrief ? 'Refresh AI brief' : 'Get AI brief for today'}
          loading={gen.isPending}
          onPress={() => gen.mutate(!!aiBrief)}
          style={{ marginTop: spacing.sm }}
        />
      ) : (
        <Text style={[type.tiny, { marginTop: spacing.sm }]}>Add an Anthropic or OpenAI key on the server for AI briefs and chat.</Text>
      )}

      {/* Ask */}
      <Text style={[type.h3, { marginTop: spacing.xl, marginBottom: spacing.sm }]}>Ask about {animalName}</Text>
      {questions.map((qq, i) => (
        <Animated.View key={qq} entering={FadeInDown.delay(250 + i * 60).springify()}>
          <PressableScale onPress={() => ask(qq)} disabled={!aiEnabled} style={[styles.rowBetween, { backgroundColor: colors.card, borderRadius: 20, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border, opacity: aiEnabled ? 1 : 0.5 }]}>
            <Text style={[type.body, { flex: 1, fontSize: 15 }]}>{qq}</Text>
            <Icon name="arrow-up-circle" size={22} />
          </PressableScale>
        </Animated.View>
      ))}
      <Button
        title={conversation ? `Continue chat · ${conversation.messageCount} messages` : `Chat with ${animalName}'s assistant`}
        icon="chatbubbles-outline"
        onPress={() => ask()}
        disabled={!aiEnabled}
        style={{ marginTop: spacing.sm }}
      />
      {voiceEnabled ? (
        <Button variant="outline" title="Talk to the assistant" icon="mic-outline" onPress={() => ask(undefined, true)} disabled={!aiEnabled} style={{ marginTop: spacing.sm }} />
      ) : null}
      {conversation ? <Text style={[type.tiny, { textAlign: 'center', marginTop: 6 }]}>Last message {relative(conversation.updatedAt)}</Text> : null}
    </View>
  );
}
