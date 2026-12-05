import React, { useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp, ZoomIn } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiApi, animalsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { AiMessage, ExpertKey } from '../api/types';
import { SourceChips } from './KnowledgeScreens';
import { MicButton, RecordingBar, SpeakButton, isRtlText, playAudio, useRecorder } from '../components/Voice';
import {
  AnimalAvatar, BackBar, Badge, Button, Card, DotGrid, Empty, ErrorView, FadeIn, Field, IconButton, KeyboardSafe, Loading,
  PressableScale, RichTitle, Screen, Section, TopBar, TypingDots, styles,
} from '../components/UI';
import Doodle from '../components/Doodle';
import { Markdown, MarkdownToolbar, applyFormat, markdownToPlain, type Format, type Selection } from '../components/Markdown';
import { EXPERT_ICON, Icon, MIcon } from '../components/Icon';
import { PROVIDER_LABEL, ProviderSwitch, ProviderTag, useAiProvider } from '../components/ProviderSwitch';
import { colors, riskColor, spacing, toneAt, type } from '../theme';
import { fmtDateTime, titleCase } from '../utils/format';
import type { RootStackParamList, ScreenProps } from '../navigation/types';

// ------------------------------------------------------------ Assistant home
export function AssistantScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const experts = useQuery({ queryKey: ['experts'], queryFn: aiApi.experts });
  const convos = useQuery({ queryKey: ['conversations'], queryFn: aiApi.conversations });
  if (experts.isLoading) return <Loading />;
  if (experts.error) return <ErrorView message={errorMessage(experts.error)} onRetry={experts.refetch} />;

  return (
    <Screen refreshing={convos.isRefetching} onRefresh={convos.refetch}>
      <TopBar
        left={<IconButton icon="sparkles" variant="dark" />}
        right={<Button small variant="secondary" icon="add" title="New chat" style={{ height: 48, backgroundColor: colors.blush }} onPress={() => nav.navigate('Chat', { expert: 'GENERAL_VET' })} />}
      />
      <FadeIn>
        <RichTitle text={'Ask **AI Experts**\nthat read your\n**animal records**'} size={32} />
      </FadeIn>
      <FadeIn index={1} style={{ marginTop: spacing.xl }}>
        <ProviderSwitch />
      </FadeIn>
      {!experts.data?.enabled ? (
        <Card tone="peach">
          <Text style={type.body}>AI isn't configured on the server yet. Add ANTHROPIC_API_KEY and/or OPENAI_API_KEY.</Text>
        </Card>
      ) : null}

      {experts.data?.items.filter((e) => !e.perAnimal).map((e, i) => (
        <Card key={e.key} tone={toneAt(i)} index={i + 2} onPress={() => nav.navigate('Chat', { expert: e.key })}>
          <View style={styles.row}>
            <View style={[styles.iconCircle, { width: 54, height: 54, borderRadius: 27 }]}>
              <MIcon name={EXPERT_ICON[e.key]} size={26} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={type.h3}>{e.name}</Text>
              <Text style={[type.small, { color: colors.text, opacity: 0.6 }]} numberOfLines={2}>{e.description}</Text>
            </View>
            <View style={[styles.iconCircle, { backgroundColor: colors.ink }]}>
              <Icon name="arrow-forward" size={18} color={colors.white} />
            </View>
          </View>
        </Card>
      ))}

      <Section title="Recent chats">
        {convos.data?.length ? (
          convos.data.map((c, i) => (
            <Card key={c.id} index={i} onPress={() => nav.navigate('Chat', { conversationId: c.id, expert: c.expert, animalId: c.animalId })}>
              <View style={styles.rowBetween}>
                <View style={styles.rowCenter}>
                  <MIcon name={EXPERT_ICON[c.expert]} size={16} color={colors.muted} />
                  <Text style={[type.tiny, { marginLeft: 6 }]}>{titleCase(c.expert)}{c.animal ? ` · ${c.animal.name}` : ''}</Text>
                </View>
                <Text style={type.tiny}>{fmtDateTime(c.updatedAt)}</Text>
              </View>
              <Text style={[type.h3, { marginTop: 6 }]} numberOfLines={1}>{c.title}</Text>
              {c.lastMessage ? <Text style={type.small} numberOfLines={2}>{markdownToPlain(c.lastMessage.content)}</Text> : null}
            </Card>
          ))
        ) : (
          <Empty icon="chatbubbles-outline" text="No conversations yet. Pick an expert above." />
        )}
      </Section>
    </Screen>
  );
}

// ------------------------------------------------------------ Chat
const SUGGESTIONS: Record<ExpertKey, string[]> = {
  GENERAL_VET: ['Is her vaccination schedule up to date?', 'Not eating well since yesterday. What should I check?'],
  MEDICAL: ['Is the current dose right for her weight?', 'When can I sell milk again after this treatment?'],
  GYNECOLOGIST: ['Best time to inseminate after heat?', 'What should I prepare before she gives birth?'],
  NUTRITIONIST: ['Suggest a daily ration for her weight', 'Which mineral supplements does she need?'],
  GROWTH_ANALYST: ['Is the monthly weight gain on target?', 'Why did growth slow down last month?'],
  CARETAKER: ['How is she doing today?', 'What should I do for her this week?'],
};

function Bubble({ m, voice, onAudio, onSource }: { m: AiMessage; voice?: boolean; onAudio?: (id: number, url: string) => void; onSource?: (documentId: number, chunkId: number) => void }) {
  const mine = m.role === 'USER';
  const rtl = isRtlText(m.content);
  const urgent = !mine && m.content.startsWith('URGENT');
  return (
    <Animated.View
      entering={(mine ? FadeInUp : FadeInDown).springify().damping(16)}
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start',
        maxWidth: '86%',
        backgroundColor: mine ? colors.ink : urgent ? colors.dangerSoft : colors.card,
        borderRadius: 24,
        borderBottomRightRadius: mine ? 6 : 24,
        borderBottomLeftRadius: mine ? 24 : 6,
        padding: 16,
        marginBottom: spacing.md,
        borderWidth: mine ? 0 : 1,
        borderColor: urgent ? colors.danger : colors.border,
      }}
    >
      {urgent ? (
        <View style={[styles.rowCenter, { marginBottom: 6 }]}>
          <Icon name="warning" size={16} color={colors.danger} />
          <Text style={{ color: colors.danger, fontWeight: '700', marginLeft: 6 }}>Urgent</Text>
        </View>
      ) : null}
      <Markdown text={urgent ? m.content.replace(/^URGENT:?\s*/, '') : m.content} color={mine ? colors.white : colors.text} fontSize={rtl ? 17 : 15} lineHeight={rtl ? 30 : 22} rtl={rtl} inverted={mine} />
      {!mine && m.sources?.length && onSource ? <SourceChips sources={m.sources} onOpen={onSource} /> : null}
      {!mine && (voice || m.audioUrl) ? <SpeakButton messageId={m.id} audioUrl={m.audioUrl} onAudio={(url) => onAudio?.(m.id, url)} /> : null}
      {!mine ? <ProviderTag provider={m.provider} model={m.model} /> : null}
    </Animated.View>
  );
}

export function ChatScreen({ route, navigation }: ScreenProps<'Chat'>) {
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { provider } = useAiProvider();
  const [conversationId, setConversationId] = useState(route.params.conversationId);
  const [animalId, setAnimalId] = useState<number | null>(route.params.animalId ?? null);
  const { expert, initialMessage, voice: startWithVoice } = route.params;
  const experts = useQuery({ queryKey: ['experts'], queryFn: aiApi.experts, staleTime: 5 * 60_000 });
  const voiceOn = !!experts.data?.voice;
  // The personal assistant is tied to one animal: no animal picker.
  const lockedAnimal = expert === 'CARETAKER';
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const list = useRef<FlatList<AiMessage>>(null);
  // Markdown composer: where the cursor is, a selection to force after a toolbar tap, and preview.
  const [sel, setSel] = useState<Selection>({ start: 0, end: 0 });
  const [forcedSel, setForcedSel] = useState<Selection | undefined>();
  const [focused, setFocused] = useState(false);
  const [preview, setPreview] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const format = (f: Format) => {
    const r = applyFormat(text, sel, f);
    setText(r.text);
    setSel(r.sel);
    setForcedSel(r.sel);
    input.current?.focus();
  };

  const convo = useQuery({ queryKey: ['conversation', conversationId], queryFn: () => aiApi.conversation(conversationId!), enabled: !!conversationId });
  const animals = useQuery({ queryKey: ['animals', '', 'ACTIVE'], queryFn: () => animalsApi.list({ status: 'ACTIVE' }), enabled: !conversationId });
  const sentInitial = useRef(false);

  useEffect(() => {
    if (convo.data?.messages) setMessages(convo.data.messages);
  }, [convo.data]);

  const send = useMutation({
    mutationFn: async (msg: string) => {
      if (!conversationId) {
        const c = await aiApi.start(expert, msg, animalId, provider);
        setConversationId(c.id);
        return c.messages || [];
      }
      return aiApi.send(conversationId, msg, provider);
    },
    onMutate: (msg) => {
      setMessages((m) => [...m, { id: -Date.now(), role: 'USER', content: msg, createdAt: new Date().toISOString() }]);
      setText('');
      setPreview(false);
    },
    onSuccess: (newMsgs) => {
      setMessages((m) => [...m.filter((x) => x.id > 0), ...newMsgs]);
      qc.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (e, msg) => {
      setMessages((m) => m.filter((x) => x.id > 0));
      setText(msg);
      Alert.alert('AI assistant', errorMessage(e));
    },
  });

  // Voice question: transcribe + answer + speak on the server, then play the answer.
  const rec = useRecorder(async (file) => {
    setMessages((m) => [...m, { id: -Date.now(), role: 'USER', content: '🎙️ …', createdAt: new Date().toISOString() }]);
    try {
      const r = await aiApi.voice(file, { conversationId, expert, animalId, provider, speak: true });
      if (!conversationId) setConversationId(r.conversationId);
      setMessages((m) => [...m.filter((x) => x.id > 0), ...r.messages]);
      qc.invalidateQueries({ queryKey: ['conversations'] });
      if (r.audioUrl) playAudio(r.audioUrl);
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id > 0));
      Alert.alert('Voice assistant', errorMessage(e));
    }
  });
  const startedVoice = useRef(false);
  useEffect(() => {
    if (startWithVoice && voiceOn && !startedVoice.current) {
      startedVoice.current = true;
      rec.start();
    }
  }, [startWithVoice, voiceOn, rec]);
  const setAudio = (id: number, url: string) => setMessages((m) => m.map((x) => (x.id === id ? { ...x, audioUrl: url } : x)));

  // Question tapped on the animal's assistant tab: send it straight away, once.
  useEffect(() => {
    if (initialMessage && !conversationId && !sentInitial.current) {
      sentInitial.current = true;
      send.mutate(initialMessage);
    }
  }, [initialMessage, conversationId, send]);

  if (conversationId && convo.isLoading) return <Loading />;
  const selectedName = animals.data?.items.find((a) => a.id === animalId)?.name || convo.data?.animal?.name;

  return (
    <KeyboardSafe style={styles.screen}>
      <DotGrid />
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20 }}>
        <BackBar onBack={() => navigation.goBack()} title={route.params.title || titleCase(expert)} right={<IconButton icon={'ellipsis-horizontal'} variant="outline" />} />
        <ProviderSwitch compact />
        {!conversationId && !lockedAnimal && animals.data?.items.length ? (
          <View style={{ marginTop: spacing.md }}>
            <Text style={[type.tiny, { marginBottom: 8 }]}>About which animal? The expert reads its records.</Text>
            <FlatList
              horizontal
              data={[{ id: 0, name: 'General', species: 'OTHER', profilePhotoUrl: null } as const, ...animals.data.items]}
              keyExtractor={(a) => String(a.id)}
              showsHorizontalScrollIndicator={false}
              renderItem={({ item, index }) => {
                const active = (animalId ?? 0) === item.id;
                return (
                  <Animated.View entering={ZoomIn.delay(index * 40)}>
                    <Pressable onPress={() => setAnimalId(item.id || null)} style={{ alignItems: 'center', marginRight: spacing.md, opacity: active ? 1 : 0.45 }}>
                      <View style={{ borderWidth: 2, borderColor: active ? colors.ink : 'transparent', borderRadius: 28, padding: 2 }}>
                        <AnimalAvatar url={item.profilePhotoUrl} species={item.species} size={46} />
                      </View>
                      <Text style={[type.tiny, active && { color: colors.ink, fontWeight: '700' }]}>{item.name}</Text>
                    </Pressable>
                  </Animated.View>
                );
              }}
            />
          </View>
        ) : selectedName ? (
          <View style={{ marginTop: spacing.sm }}><Badge text={`About ${selectedName}`} light /></View>
        ) : null}
      </View>

      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={{ padding: 20, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingTop: spacing.lg }}>
            <Doodle main={EXPERT_ICON[expert]} satellites={['robot-outline', 'message-text-outline']} fill={colors.lavenderStrong} size={170} />
            <Text style={[type.small, { marginVertical: spacing.lg }]}>Try asking</Text>
            {SUGGESTIONS[expert].map((s, i) => (
              <FadeIn key={s} index={i} style={{ alignSelf: 'stretch' }}>
                <PressableScale onPress={() => send.mutate(s)} style={[styles.rowBetween, { backgroundColor: colors.card, borderRadius: 20, padding: 16, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border }]}>
                  <Text style={[type.body, { flex: 1 }]}>{s}</Text>
                  <Icon name="arrow-up-circle" size={22} />
                </PressableScale>
              </FadeIn>
            ))}
          </View>
        }
        renderItem={({ item }) => <Bubble m={item} voice={voiceOn} onAudio={setAudio} onSource={(documentId, chunkId) => navigation.navigate('KnowledgeDoc', { documentId, chunkId })} />}
        ListFooterComponent={
          send.isPending ? (
            <Animated.View entering={FadeInDown} style={{ alignSelf: 'flex-start', backgroundColor: colors.card, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, borderWidth: 1, borderColor: colors.border }}>
              <TypingDots />
              <Text style={type.tiny}>{provider ? `${PROVIDER_LABEL[provider]} is reviewing the records` : 'Thinking'}</Text>
            </Animated.View>
          ) : undefined
        }
      />
      <RecordingBar rec={rec} onCancel={() => rec.stop(false)} />
      {(focused || text) && rec.state === 'idle' ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          {preview ? (
            <View style={{ backgroundColor: colors.card, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 12, marginBottom: 8, maxHeight: 200 }}>
              <ScrollView keyboardShouldPersistTaps="handled">
                {text.trim() ? <Markdown text={text} rtl={isRtlText(text)} /> : <Text style={type.small}>Nothing to preview yet.</Text>}
              </ScrollView>
            </View>
          ) : null}
          <MarkdownToolbar onFormat={format} preview={preview} onTogglePreview={() => setPreview((p) => !p)} />
        </View>
      ) : null}
      <View style={[styles.rowCenter, { padding: 12, paddingBottom: (focused ? 0 : insets.bottom) + 12, gap: 10 }]}>
        <View style={[styles.inputWrap, { flex: 1, backgroundColor: colors.card, borderColor: colors.border }]}>
          <TextInput
            ref={input}
            value={text}
            onChangeText={setText}
            selection={forcedSel}
            onSelectionChange={(e) => {
              setSel(e.nativeEvent.selection);
              if (forcedSel) setForcedSel(undefined);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={voiceOn ? 'Type, or tap the mic to talk…' : 'Describe symptoms or ask…'}
            placeholderTextColor={colors.faint}
            multiline
            editable={rec.state === 'idle' && !preview}
            style={[styles.input, { maxHeight: 120, writingDirection: isRtlText(text) ? 'rtl' : 'ltr', textAlign: isRtlText(text) ? 'right' : 'left' }]}
          />
        </View>
        {voiceOn && (!text.trim() || rec.state !== 'idle') ? (
          <MicButton rec={rec} />
        ) : (
          <IconButton icon="arrow-up" variant="dark" size={52} onPress={() => text.trim() && !send.isPending && send.mutate(text.trim())} accessibilityLabel="Send" />
        )}
      </View>
    </KeyboardSafe>
  );
}

// ------------------------------------------------------------ AI report
const REPORT_LABEL = {
  FULL_HEALTH: 'Full health review', GROWTH: 'Growth analysis', MEDICATION_REVIEW: 'Medication review',
  REPRODUCTION: 'Reproduction review', PHOTO: 'Photo assessment',
};

export function AiReportScreen({ route, navigation }: ScreenProps<'AiReport'>) {
  const qc = useQueryClient();
  const { provider } = useAiProvider();
  const [reportId, setReportId] = useState(route.params.reportId);
  const [question, setQuestion] = useState('');
  const reportType = route.params.type;

  const report = useQuery({
    queryKey: ['report', reportId],
    queryFn: () => aiApi.report(reportId!),
    enabled: !!reportId,
    refetchInterval: (q) => (q.state.data && ['QUEUED', 'PROCESSING'].includes(q.state.data.status) ? 3000 : false),
  });
  const create = useMutation({
    mutationFn: () => aiApi.requestReport(route.params.animalId!, reportType!, question.trim() || undefined, route.params.photoId, provider),
    onSuccess: (r) => {
      setReportId(r.id);
      qc.invalidateQueries({ queryKey: ['reports'] });
    },
    onError: (e) => Alert.alert('AI analysis', errorMessage(e)),
  });
  const r = report.data;
  const back = <BackBar onBack={() => navigation.goBack()} />;

  if (!reportId) {
    return (
      <Screen>
        {back}
        <FadeIn><RichTitle text={`**${REPORT_LABEL[reportType!]}**\nby your AI expert`} size={34} /></FadeIn>
        <FadeIn index={1} style={{ alignItems: 'center', marginVertical: spacing.xl }}>
          <Doodle main="file-chart-outline" satellites={['scale-bathroom', 'pill', 'stethoscope']} fill={colors.peachStrong} size={200} />
        </FadeIn>
        <Text style={[type.body, { marginBottom: spacing.lg }]}>
          The expert reviews the full record (weights, health, medicines{reportType === 'PHOTO' ? ' and the selected photo' : ', breeding'}) and writes a structured report in the background. We'll alert you when it's ready.
        </Text>
        <ProviderSwitch />
        <Field label="Anything specific to look at? (optional)" value={question} onChangeText={setQuestion} multiline />
        <Button title="Start analysis" icon="sparkles" onPress={() => create.mutate()} loading={create.isPending} />
      </Screen>
    );
  }
  if (report.isLoading || !r) return <Loading />;
  if (r.status === 'QUEUED' || r.status === 'PROCESSING') {
    return (
      <Screen scroll={false} style={{ padding: 20 }}>
        {back}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Doodle main="robot-outline" satellites={['magnify', 'chart-line', 'clipboard-text-outline']} fill={colors.lavenderStrong} size={220} />
          <Text style={[type.h2, { marginTop: spacing.xl }]}>{r.status === 'QUEUED' ? 'In the queue…' : 'Analysing records…'}</Text>
          <TypingDots />
          <Text style={[type.small, { textAlign: 'center', marginTop: spacing.sm }]}>Usually under a minute. You can leave, we'll notify you.</Text>
        </View>
      </Screen>
    );
  }
  if (r.status === 'FAILED') return <ErrorView message={`Analysis failed: ${r.error || 'unknown error'}`} />;
  const res = r.result!;
  const sevColor = { INFO: colors.info, WARNING: colors.warning, CRITICAL: colors.danger };
  const prio = { LOW: 'lime', MEDIUM: 'peach', HIGH: 'pink' } as const;

  return (
    <Screen>
      {back}
      <Card tone={res.riskLevel === 'LOW' ? 'lime' : res.riskLevel === 'MEDIUM' ? 'peach' : 'pink'} index={0}>
        <View style={styles.rowBetween}>
          <View style={styles.rowCenter}>
            <View style={styles.iconCircle}><Icon name="shield-checkmark-outline" size={18} color={riskColor(res.riskLevel)} /></View>
            <Text style={[type.h3, { marginLeft: spacing.md }]}>{REPORT_LABEL[r.type]}</Text>
          </View>
          <Badge text={`${titleCase(res.riskLevel)} risk`} />
        </View>
        <Text style={[type.body, { marginTop: spacing.lg, lineHeight: 22 }]}>{res.summary}</Text>
        {res.vetVisitRecommended ? (
          <View style={[styles.rowCenter, { marginTop: spacing.md }]}>
            <MIcon name="stethoscope" size={18} color={colors.danger} />
            <Text style={[type.h3, { color: colors.danger, marginLeft: 6 }]}>A vet visit is recommended</Text>
          </View>
        ) : null}
        <ProviderTag provider={r.provider} model={r.model} />
      </Card>
      {res.findings.length ? (
        <Section title="Findings">
          {res.findings.map((f, i) => (
            <Card key={i} index={i}>
              <View style={styles.rowBetween}>
                <Text style={[type.h3, { flex: 1 }]}>{f.title}</Text>
                <Badge text={titleCase(f.severity)} color={sevColor[f.severity]} light />
              </View>
              <Text style={[type.body, { marginTop: 6 }]}>{f.detail}</Text>
            </Card>
          ))}
        </Section>
      ) : null}
      {res.recommendations.length ? (
        <Section title="What to do">
          {res.recommendations.map((rec, i) => (
            <Card key={i} tone={prio[rec.priority]} index={i}>
              <View style={styles.row}>
                <View style={[styles.iconCircle, { backgroundColor: colors.ink }]}>
                  <Text style={{ color: colors.white, fontWeight: '700' }}>{i + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={type.body}>{rec.action}</Text>
                  <Text style={type.tiny}>{titleCase(rec.priority)} priority · {rec.timeframe}</Text>
                </View>
              </View>
            </Card>
          ))}
        </Section>
      ) : null}
      {res.watchFor.length ? (
        <Section title="Watch for">
          <Card>
            {res.watchFor.map((w, i) => (
              <View key={i} style={[styles.rowCenter, { paddingVertical: 4, alignItems: 'flex-start' }]}>
                <Icon name="eye-outline" size={16} color={colors.muted} style={{ marginTop: 3 }} />
                <Text style={[type.body, { marginLeft: 8, flex: 1 }]}>{w}</Text>
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
      {[['Growth', res.growthAssessment], ['Medicines', res.medicationNotes], ['Reproduction', res.reproductionNotes]].map(([t, v]) =>
        v ? <Section key={t} title={t}><Card><Text style={type.body}>{v}</Text></Card></Section> : null,
      )}
      <Button
        title="Discuss with the expert"
        iconRight="arrow-forward"
        style={{ marginTop: spacing.xl }}
        onPress={() => navigation.navigate('Chat', { expert: r.type === 'REPRODUCTION' ? 'GYNECOLOGIST' : r.type === 'MEDICATION_REVIEW' ? 'MEDICAL' : 'GENERAL_VET', animalId: r.animalId })}
      />
      <Text style={[type.tiny, { marginTop: spacing.lg, textAlign: 'center' }]}>AI-generated. Confirm diagnoses and treatments with a veterinarian.</Text>
    </Screen>
  );
}
