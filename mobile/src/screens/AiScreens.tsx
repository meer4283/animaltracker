import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiApi, animalsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { AiMessage, ExpertKey } from '../api/types';
import { AnimalAvatar, Badge, Button, Card, Empty, ErrorView, Field, Loading, Screen, Section, styles } from '../components/UI';
import { colors, radius, riskColor, spacing, type } from '../theme';
import { fmtDateTime, titleCase } from '../utils/format';
import type { RootStackParamList, ScreenProps } from '../navigation/types';

const EXPERT_ICON: Record<ExpertKey, string> = {
  GENERAL_VET: '🩺', MEDICAL: '💊', GYNECOLOGIST: '🧬', NUTRITIONIST: '🌾', GROWTH_ANALYST: '📈',
};

// ------------------------------------------------------------ Assistant home
export function AssistantScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const experts = useQuery({ queryKey: ['experts'], queryFn: aiApi.experts });
  const convos = useQuery({ queryKey: ['conversations'], queryFn: aiApi.conversations });
  if (experts.isLoading) return <Loading />;
  if (experts.error) return <ErrorView message={errorMessage(experts.error)} onRetry={experts.refetch} />;

  return (
    <Screen refreshing={convos.isRefetching} onRefresh={convos.refetch}>
      <Text style={type.h2}>AI animal health experts</Text>
      <Text style={[type.small, { marginBottom: spacing.md }]}>
        Answers use your animal's real records. AI advice does not replace a hands-on vet examination.
      </Text>
      {!experts.data?.enabled ? (
        <Card style={{ backgroundColor: colors.warningSoft }}>
          <Text style={type.body}>AI is not configured on the server yet (ANTHROPIC_API_KEY missing).</Text>
        </Card>
      ) : null}
      {experts.data?.items.map((e) => (
        <Card key={e.key} onPress={() => nav.navigate('Chat', { expert: e.key })}>
          <View style={styles.row}>
            <Text style={{ fontSize: 30 }}>{EXPERT_ICON[e.key]}</Text>
            <View style={{ flex: 1 }}>
              <Text style={type.h3}>{e.name}</Text>
              <Text style={type.small}>{e.description}</Text>
            </View>
          </View>
        </Card>
      ))}
      <Section title="Recent conversations">
        {convos.data?.length ? (
          convos.data.map((c) => (
            <Card key={c.id} onPress={() => nav.navigate('Chat', { conversationId: c.id, expert: c.expert, animalId: c.animalId })}>
              <View style={styles.rowBetween}>
                <Text style={type.small}>{EXPERT_ICON[c.expert]} {titleCase(c.expert)}{c.animal ? ` · ${c.animal.name}` : ''}</Text>
                <Text style={type.small}>{fmtDateTime(c.updatedAt)}</Text>
              </View>
              <Text style={type.h3} numberOfLines={1}>{c.title}</Text>
              {c.lastMessage ? <Text style={type.small} numberOfLines={2}>{c.lastMessage.content}</Text> : null}
            </Card>
          ))
        ) : (
          <Empty text="No conversations yet." />
        )}
      </Section>
    </Screen>
  );
}

// ------------------------------------------------------------ Chat
export function ChatScreen({ route, navigation }: ScreenProps<'Chat'>) {
  const qc = useQueryClient();
  const [conversationId, setConversationId] = useState(route.params.conversationId);
  const [animalId, setAnimalId] = useState<number | null>(route.params.animalId ?? null);
  const { expert } = route.params;
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const list = useRef<FlatList<AiMessage>>(null);

  const convo = useQuery({ queryKey: ['conversation', conversationId], queryFn: () => aiApi.conversation(conversationId!), enabled: !!conversationId });
  const animals = useQuery({ queryKey: ['animals', '', 'ACTIVE'], queryFn: () => animalsApi.list({ status: 'ACTIVE' }), enabled: !conversationId });

  useEffect(() => {
    if (convo.data?.messages) setMessages(convo.data.messages);
  }, [convo.data]);
  useLayoutEffect(() => {
    navigation.setOptions({ title: `${EXPERT_ICON[expert]} ${titleCase(expert)}` });
  }, [navigation, expert]);

  const send = useMutation({
    mutationFn: async (msg: string) => {
      if (!conversationId) {
        const c = await aiApi.start(expert, msg, animalId);
        setConversationId(c.id);
        return c.messages || [];
      }
      return aiApi.send(conversationId, msg);
    },
    onMutate: (msg) => {
      setMessages((m) => [...m, { id: -Date.now(), role: 'USER', content: msg, createdAt: new Date().toISOString() }]);
      setText('');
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

  const suggestions: Record<ExpertKey, string[]> = {
    GENERAL_VET: ['Is her vaccination schedule up to date?', 'She is not eating well since yesterday, what should I check?'],
    MEDICAL: ['Is the current dose right for her weight?', 'When can I sell milk again after this treatment?'],
    GYNECOLOGIST: ['When is the best time to inseminate after heat?', 'What should I prepare before she gives birth?'],
    NUTRITIONIST: ['Suggest a daily ration for her weight and stage', 'Which mineral supplements does she need?'],
    GROWTH_ANALYST: ['Is the monthly weight gain on target?', 'Why did growth slow down last month?'],
  };

  if (conversationId && convo.isLoading) return <Loading />;
  const selectedName = animals.data?.items.find((a) => a.id === animalId)?.name || convo.data?.animal?.name;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      {!conversationId && animals.data?.items.length ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
          <Text style={[type.small, { marginBottom: 6 }]}>About which animal? (the expert reads its records)</Text>
          <FlatList
            horizontal
            data={[{ id: 0, name: 'General', species: 'OTHER', profilePhotoUrl: null } as const, ...animals.data.items]}
            keyExtractor={(a) => String(a.id)}
            showsHorizontalScrollIndicator={false}
            renderItem={({ item }) => {
              const active = (animalId ?? 0) === item.id;
              return (
                <Pressable onPress={() => setAnimalId(item.id || null)} style={{ alignItems: 'center', marginRight: spacing.md, opacity: active ? 1 : 0.5 }}>
                  <AnimalAvatar url={item.profilePhotoUrl} species={item.species} size={44} />
                  <Text style={[type.small, active && { color: colors.primary, fontWeight: '700' }]}>{item.name}</Text>
                </Pressable>
              );
            }}
          />
        </View>
      ) : selectedName ? (
        <Text style={[type.small, { paddingHorizontal: spacing.lg, paddingTop: spacing.sm }]}>About: {selectedName}</Text>
      ) : null}

      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={{ padding: spacing.lg, flexGrow: 1 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          <View style={{ paddingTop: spacing.xl }}>
            <Text style={[type.small, { textAlign: 'center', marginBottom: spacing.md }]}>Try asking:</Text>
            {suggestions[expert].map((s) => (
              <Button key={s} small variant="secondary" title={s} onPress={() => send.mutate(s)} style={{ marginBottom: spacing.sm }} />
            ))}
          </View>
        }
        renderItem={({ item }) => {
          const mine = item.role === 'USER';
          const urgent = !mine && item.content.startsWith('URGENT');
          return (
            <View
              style={{
                alignSelf: mine ? 'flex-end' : 'flex-start',
                maxWidth: '88%',
                backgroundColor: mine ? colors.primary : urgent ? colors.dangerSoft : colors.card,
                borderRadius: radius.lg,
                padding: spacing.md,
                marginBottom: spacing.sm,
                borderWidth: mine ? 0 : 1,
                borderColor: urgent ? colors.danger : colors.border,
              }}
            >
              <Text selectable style={{ color: mine ? colors.white : colors.text, fontSize: 15, lineHeight: 21 }}>{item.content}</Text>
            </View>
          );
        }}
        ListFooterComponent={
          send.isPending ? (
            <View style={[styles.row, { marginTop: spacing.sm }]}>
              <ActivityIndicator color={colors.primary} />
              <Text style={type.small}>The expert is reviewing the records…</Text>
            </View>
          ) : undefined
        }
      />
      <View style={[styles.row, { padding: spacing.md, backgroundColor: colors.card, borderTopWidth: 1, borderColor: colors.border }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Describe symptoms or ask a question…"
          placeholderTextColor={colors.muted}
          multiline
          style={[styles.input, { flex: 1, maxHeight: 120 }]}
        />
        <Button title="Send" small onPress={() => text.trim() && send.mutate(text.trim())} disabled={!text.trim() || send.isPending} />
      </View>
    </KeyboardAvoidingView>
  );
}

// ------------------------------------------------------------ AI report
const REPORT_LABEL = {
  FULL_HEALTH: 'Full health review', GROWTH: 'Growth analysis', MEDICATION_REVIEW: 'Medication review',
  REPRODUCTION: 'Reproduction review', PHOTO: 'Photo assessment',
};

export function AiReportScreen({ route, navigation }: ScreenProps<'AiReport'>) {
  const qc = useQueryClient();
  const [reportId, setReportId] = useState(route.params.reportId);
  const [question, setQuestion] = useState('');
  const reportType = route.params.type;

  const report = useQuery({
    queryKey: ['report', reportId],
    queryFn: () => aiApi.report(reportId!),
    enabled: !!reportId,
    // Poll while the RabbitMQ worker is processing.
    refetchInterval: (q) => (q.state.data && ['QUEUED', 'PROCESSING'].includes(q.state.data.status) ? 3000 : false),
  });
  const create = useMutation({
    mutationFn: () => aiApi.requestReport(route.params.animalId!, reportType!, question.trim() || undefined, route.params.photoId),
    onSuccess: (r) => {
      setReportId(r.id);
      qc.invalidateQueries({ queryKey: ['reports'] });
    },
    onError: (e) => Alert.alert('AI analysis', errorMessage(e)),
  });
  const r = report.data;
  useLayoutEffect(() => navigation.setOptions({ title: REPORT_LABEL[(r?.type || reportType) ?? 'FULL_HEALTH'] }), [navigation, r?.type, reportType]);

  if (!reportId) {
    return (
      <Screen>
        <Text style={type.h2}>{REPORT_LABEL[reportType!]}</Text>
        <Text style={[type.small, { marginBottom: spacing.lg }]}>
          The AI expert reviews this animal's full record (weights, health, medicines{reportType === 'PHOTO' ? ', and the selected photo' : ', breeding'}) and writes a structured report. It runs in the background - you'll get an alert when it's ready.
        </Text>
        <Field label="Anything specific to look at? (optional)" value={question} onChangeText={setQuestion} multiline />
        <Button title="Start analysis" onPress={() => create.mutate()} loading={create.isPending} />
      </Screen>
    );
  }
  if (report.isLoading || !r) return <Loading />;
  if (r.status === 'QUEUED' || r.status === 'PROCESSING') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[type.h3, { marginTop: spacing.lg }]}>{r.status === 'QUEUED' ? 'Queued…' : 'Analysing records…'}</Text>
        <Text style={[type.small, { textAlign: 'center', marginTop: spacing.sm }]}>This usually takes under a minute. You can leave this screen; we'll notify you.</Text>
      </View>
    );
  }
  if (r.status === 'FAILED') return <ErrorView message={`Analysis failed: ${r.error || 'unknown error'}`} />;
  const res = r.result!;
  const sevColor = { INFO: colors.info, WARNING: colors.warning, CRITICAL: colors.danger };
  const prioColor = { LOW: colors.muted, MEDIUM: colors.warning, HIGH: colors.danger };

  return (
    <Screen>
      <Card style={{ borderColor: riskColor(res.riskLevel), borderWidth: 1.5 }}>
        <View style={styles.rowBetween}>
          <Text style={type.small}>{r.animal?.name} · {fmtDateTime(r.completedAt)}</Text>
          <Badge text={`${res.riskLevel} risk`} color={riskColor(res.riskLevel)} />
        </View>
        <Text style={[type.body, { marginTop: spacing.sm, lineHeight: 21 }]}>{res.summary}</Text>
        {res.vetVisitRecommended ? <Text style={[type.h3, { color: colors.danger, marginTop: spacing.sm }]}>🩺 A vet visit is recommended</Text> : null}
      </Card>
      {res.findings.length ? (
        <Section title="Findings">
          {res.findings.map((f, i) => (
            <Card key={i}>
              <View style={styles.rowBetween}>
                <Text style={[type.h3, { flex: 1 }]}>{f.title}</Text>
                <Badge text={f.severity} color={sevColor[f.severity]} />
              </View>
              <Text style={[type.body, { marginTop: 4 }]}>{f.detail}</Text>
            </Card>
          ))}
        </Section>
      ) : null}
      {res.recommendations.length ? (
        <Section title="What to do">
          {res.recommendations.map((rec, i) => (
            <Card key={i}>
              <Text style={type.body}>{rec.action}</Text>
              <Text style={[type.small, { color: prioColor[rec.priority] }]}>{rec.priority} priority · {rec.timeframe}</Text>
            </Card>
          ))}
        </Section>
      ) : null}
      {res.watchFor.length ? (
        <Section title="Watch for">
          <Card>{res.watchFor.map((w, i) => <Text key={i} style={type.body}>• {w}</Text>)}</Card>
        </Section>
      ) : null}
      {[['Growth', res.growthAssessment], ['Medicines', res.medicationNotes], ['Reproduction', res.reproductionNotes]].map(([t, v]) =>
        v ? <Section key={t} title={t}><Card><Text style={type.body}>{v}</Text></Card></Section> : null,
      )}
      <Button
        variant="secondary"
        title="Discuss with the AI vet →"
        style={{ marginTop: spacing.lg }}
        onPress={() => navigation.navigate('Chat', { expert: r.type === 'REPRODUCTION' ? 'GYNECOLOGIST' : r.type === 'MEDICATION_REVIEW' ? 'MEDICAL' : 'GENERAL_VET', animalId: r.animalId })}
      />
      <Text style={[type.small, { marginTop: spacing.lg, textAlign: 'center' }]}>AI-generated. Confirm diagnoses and treatments with a veterinarian.</Text>
    </Screen>
  );
}

