/**
 * AI knowledge base: upload care guides (PDF, Word, text) that the AI experts
 * read from when they answer. Each document is split into passages and
 * embedded on the server; answers then show which guide and page they used.
 */
import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorCodes, isErrorWithCode, keepLocalCopy, pick, types } from '@react-native-documents/picker';
import { knowledgeApi, type UploadFile } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { KnowledgeDocument, KnowledgeHit, Species } from '../api/types';
import {
  BackBar, Badge, Button, Card, Chips, Empty, ErrorView, FadeIn, Field, IconButton, Loading, PressableScale, RichTitle, Screen, Section, styles,
} from '../components/UI';
import { Icon, MIcon } from '../components/Icon';
import { useAuth } from '../auth/AuthContext';
import { colors, spacing, type } from '../theme';
import { fmtDate, relative, titleCase } from '../utils/format';
import { useHerds } from './FarmScreens';
import type { ScreenProps } from '../navigation/types';

const SPECIES: Species[] = ['GOAT', 'SHEEP', 'COW', 'BUFFALO', 'POULTRY', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'RABBIT', 'OTHER'];
const fmtSize = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fileIcon = (mime: string) => (mime.includes('pdf') ? 'file-pdf-box' : mime.includes('word') ? 'file-word-box' : 'file-document-outline');

/** Open the system file picker; returns a local copy the upload can read. */
async function pickDocument(): Promise<(UploadFile & { size: number | null }) | null> {
  try {
    const [file] = await pick({ type: [types.pdf, types.docx, types.plainText], mode: 'import' });
    const name = file.name || 'document.pdf';
    // Android gives a content:// link that can go away; copy it into the app's cache first.
    const [copy] = await keepLocalCopy({ files: [{ uri: file.uri, fileName: name }], destination: 'cachesDirectory' });
    if (copy.status !== 'success') throw new Error(copy.copyError || 'Could not read the file');
    const typeFor = name.toLowerCase().endsWith('.docx')
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : name.toLowerCase().match(/\.(txt|md)$/)
        ? 'text/plain'
        : 'application/pdf';
    return { uri: copy.localUri, name, type: file.type && file.type !== 'application/octet-stream' ? file.type : typeFor, size: file.size };
  } catch (e) {
    if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) return null;
    Alert.alert('Could not open the file', errorMessage(e));
    return null;
  }
}

function StatusBadge({ d }: { d: KnowledgeDocument }) {
  if (d.status === 'PROCESSING') return <Badge text="Reading…" color={colors.warning} />;
  if (d.status === 'FAILED') return <Badge text="Failed" color={colors.danger} />;
  return <Badge text={d.embedded ? 'Ready · smart search' : 'Ready · keyword search'} color={colors.success} light />;
}

function DocCard({ d, index, onPress }: { d: KnowledgeDocument; index: number; onPress: () => void }) {
  return (
    <Card index={index} onPress={onPress}>
      <View style={styles.row}>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}>
          <MIcon name={fileIcon(d.mimeType)} size={24} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={type.h3} numberOfLines={2}>{d.title}</Text>
          <Text style={type.tiny} numberOfLines={1}>
            {[d.species ? titleCase(d.species) : 'All animals', d.pages ? `${d.pages} pages` : null, d.chunkCount ? `${d.chunkCount} passages` : null, fmtSize(d.sizeBytes)].filter(Boolean).join(' · ')}
          </Text>
          <View style={[styles.rowCenter, { gap: 6, marginTop: 6, flexWrap: 'wrap' }]}>
            <StatusBadge d={d} />
            {d.shared ? <Badge text="Shared library" light /> : d.farm ? <Badge text={d.farm} light /> : null}
          </View>
          {d.status === 'FAILED' && d.error ? <Text style={[type.tiny, { color: colors.danger, marginTop: 4 }]} numberOfLines={3}>{d.error}</Text> : null}
        </View>
      </View>
    </Card>
  );
}

// ================================================================== library
export function KnowledgeScreen({ navigation }: ScreenProps<'Knowledge'>) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const herds = useHerds().filter((h) => h.ownerId === user?.id || h.canEdit);
  const q = useQuery({
    queryKey: ['knowledge'],
    queryFn: knowledgeApi.list,
    // Keep checking while a document is being read.
    refetchInterval: (query) => (query.state.data?.items.some((d) => d.status === 'PROCESSING') ? 2500 : false),
  });
  const [pending, setPending] = useState<(UploadFile & { size: number | null }) | null>(null);
  const [title, setTitle] = useState('');
  const [species, setSpecies] = useState<Species | 'ALL'>('ALL');
  const [where, setWhere] = useState<string>('mine');
  const [question, setQuestion] = useState('');
  const [hits, setHits] = useState<KnowledgeHit[] | null>(null);

  const upload = useMutation({
    mutationFn: () =>
      knowledgeApi.upload(
        pending!,
        { title: title.trim() || undefined, species: species === 'ALL' ? null : species },
        where === 'shared' ? { shared: true } : where === 'mine' ? {} : { ownerId: Number(where) },
      ),
    onSuccess: () => {
      setPending(null);
      setTitle('');
      qc.invalidateQueries({ queryKey: ['knowledge'] });
    },
    onError: (e) => Alert.alert('Upload failed', errorMessage(e)),
  });
  const search = useMutation({
    mutationFn: () => knowledgeApi.search(question.trim()),
    onSuccess: (r) => setHits(r.hits),
    onError: (e) => Alert.alert('Search failed', errorMessage(e)),
  });

  const choose = async () => {
    const file = await pickDocument();
    if (!file) return;
    if (q.data && file.size && file.size > q.data.maxMb * 1024 * 1024) {
      Alert.alert('File too large', `Documents can be up to ${q.data.maxMb} MB.`);
      return;
    }
    setPending(file);
    setTitle(file.name.replace(/\.(pdf|docx|txt|md)$/i, '').replace(/[_-]+/g, ' '));
    const lower = file.name.toLowerCase();
    const guess = SPECIES.find((sp) => lower.includes(sp.toLowerCase()) || (sp === 'COW' && lower.includes('cattle')) || (sp === 'POULTRY' && /chicken|poultry|hen/.test(lower)));
    setSpecies(guess ?? 'ALL');
  };

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { items, embeddings, canUploadShared } = q.data;
  const placeOptions = [
    ...herds.map((h) => ({ key: h.ownerId === user?.id ? 'mine' : String(h.ownerId), label: h.ownerId === user?.id ? 'My farm' : h.name })),
    ...(canUploadShared ? [{ key: 'shared', label: 'Shared library (all farms)' }] : []),
  ];

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn><RichTitle text={'AI **knowledge**\nbase'} size={34} /></FadeIn>
      <Text style={[type.small, { marginTop: spacing.sm }]}>
        Upload care guides, vet manuals or your own farm notes. The AI experts and the voice assistant read the matching parts before answering, and show which guide and page they used.
      </Text>

      {!embeddings.enabled ? (
        <Card tone="peach" style={{ marginTop: spacing.md }}>
          <Text style={type.h3}>Keyword search only</Text>
          <Text style={[type.small, { color: colors.text }]}>
            The server has no OpenAI key, so documents are searched by words instead of meaning. Add OPENAI_API_KEY on the server, then tap Re-read on each document to switch on smart search.
          </Text>
        </Card>
      ) : null}

      {pending ? (
        <Card tone="lime" style={{ marginTop: spacing.md }}>
          <View style={styles.row}>
            <MIcon name={fileIcon(pending.type)} size={26} />
            <View style={{ flex: 1 }}>
              <Text style={type.h3} numberOfLines={1}>{pending.name}</Text>
              <Text style={type.tiny}>{pending.size ? fmtSize(pending.size) : ''}</Text>
            </View>
            <IconButton icon="close" onPress={() => setPending(null)} accessibilityLabel="Cancel upload" />
          </View>
          <Field label="Title" value={title} onChangeText={setTitle} />
          <Chips label="About" options={['ALL', ...SPECIES] as (Species | 'ALL')[]} value={species} onChange={setSpecies} labels={{ ALL: 'All animals' }} />
          {placeOptions.length > 1 ? <Chips label="Add to" options={placeOptions.map((p) => p.key)} labels={Object.fromEntries(placeOptions.map((p) => [p.key, p.label]))} value={where} onChange={setWhere} /> : null}
          <Button title="Upload and read" icon="cloud-upload-outline" onPress={() => upload.mutate()} loading={upload.isPending} />
        </Card>
      ) : (
        <Button title="Upload a document" icon="document-attach-outline" onPress={choose} style={{ marginTop: spacing.lg }} />
      )}
      <Text style={[type.tiny, { textAlign: 'center', marginTop: spacing.sm }]}>PDF, Word (.docx) or text, up to {q.data.maxMb} MB. Scanned (photo) PDFs can't be read yet.</Text>

      <Section title={`Documents (${items.length})`}>
        {items.map((d, i) => (
          <DocCard key={d.id} d={d} index={i} onPress={() => navigation.navigate('KnowledgeDoc', { documentId: d.id })} />
        ))}
        {!items.length ? <Empty icon="library-outline" text="No documents yet. Start with a care guide for the animals you keep." /> : null}
      </Section>

      {items.some((d) => d.status === 'READY') ? (
        <Section title="Try a question">
          <Text style={[type.small, { marginBottom: spacing.sm }]}>See which passages the AI would read for a question.</Text>
          <Field label="Question" value={question} onChangeText={setQuestion} placeholder="e.g. How much wanda for a pregnant goat?" />
          <Button variant="outline" icon="search" title="Search the library" onPress={() => search.mutate()} loading={search.isPending} disabled={question.trim().length < 3} />
          {hits ? (
            hits.length ? (
              hits.map((h, i) => (
                <Animated.View key={h.chunkId} entering={FadeInDown.delay(i * 60).springify()}>
                  <Card style={{ marginTop: spacing.sm }} onPress={() => navigation.navigate('KnowledgeDoc', { documentId: h.documentId, chunkId: h.chunkId })}>
                    <Text style={type.tiny}>{h.title}{h.page ? ` · page ${h.page}` : ''}{h.heading ? ` · ${h.heading}` : ''}</Text>
                    <Text style={[type.body, { marginTop: 4 }]} numberOfLines={5}>{h.content}</Text>
                  </Card>
                </Animated.View>
              ))
            ) : (
              <Text style={[type.small, { marginTop: spacing.md }]}>Nothing in the library matches. The AI will answer from general knowledge.</Text>
            )
          ) : null}
        </Section>
      ) : null}
    </Screen>
  );
}

// ================================================================== one document
export function KnowledgeDocScreen({ navigation, route }: ScreenProps<'KnowledgeDoc'>) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['knowledge', route.params.documentId],
    queryFn: () => knowledgeApi.get(route.params.documentId),
    refetchInterval: (query) => (query.state.data?.document.status === 'PROCESSING' ? 2500 : false),
  });
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [species, setSpecies] = useState<Species | 'ALL'>('ALL');
  const refresh = () => qc.invalidateQueries({ queryKey: ['knowledge'] });
  const save = useMutation({
    mutationFn: () => knowledgeApi.update(route.params.documentId, { title: title.trim(), species: species === 'ALL' ? null : species }),
    onSuccess: () => {
      setEditing(false);
      refresh();
    },
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  const reindex = useMutation({ mutationFn: () => knowledgeApi.reindex(route.params.documentId), onSuccess: refresh, onError: (e) => Alert.alert('Could not re-read', errorMessage(e)) });
  const remove = useMutation({
    mutationFn: () => knowledgeApi.remove(route.params.documentId),
    onSuccess: () => {
      refresh();
      navigation.goBack();
    },
    onError: (e) => Alert.alert('Could not delete', errorMessage(e)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView message={errorMessage(q.error)} onRetry={q.refetch} />;
  const { document: d, chunks } = q.data;
  const focus = route.params.chunkId;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <BackBar
        onBack={() => navigation.goBack()}
        right={d.canEdit ? <IconButton icon="create-outline" onPress={() => { setTitle(d.title); setSpecies(d.species ?? 'ALL'); setEditing((x) => !x); }} accessibilityLabel="Edit document" /> : undefined}
      />
      <FadeIn>
        <Card tone="lavender">
          <MIcon name={fileIcon(d.mimeType)} size={28} />
          <Text style={[type.h2, { marginTop: spacing.sm }]}>{d.title}</Text>
          <Text style={[type.small, { color: colors.text }]}>{d.fileName} · {fmtSize(d.sizeBytes)} · added {fmtDate(d.createdAt)}</Text>
          <View style={[styles.rowCenter, { gap: 6, marginTop: spacing.md, flexWrap: 'wrap' }]}>
            <StatusBadge d={d} />
            <Badge text={d.species ? titleCase(d.species) : 'All animals'} light />
            {d.shared ? <Badge text="Shared library" light /> : null}
          </View>
          {d.status === 'READY' ? (
            <Text style={[type.small, { marginTop: spacing.md, color: colors.text }]}>
              {d.pages} pages · {d.wordCount?.toLocaleString()} words · {d.chunkCount} passages{d.embeddingModel ? ` · ${d.embeddingModel}` : ''} · updated {relative(d.updatedAt)}
            </Text>
          ) : null}
          {d.error ? <Text style={[type.small, { color: colors.danger, marginTop: spacing.sm }]}>{d.error}</Text> : null}
        </Card>
      </FadeIn>

      {editing ? (
        <Card>
          <Field label="Title" value={title} onChangeText={setTitle} />
          <Chips label="About" options={['ALL', ...SPECIES] as (Species | 'ALL')[]} value={species} onChange={setSpecies} labels={{ ALL: 'All animals' }} />
          <Button title="Save" icon="checkmark" onPress={() => save.mutate()} loading={save.isPending} disabled={!title.trim()} />
        </Card>
      ) : null}

      <Section title="Passages the AI reads">
        {d.status === 'PROCESSING' ? <Text style={type.small}>Reading the document… this takes a few seconds per page.</Text> : null}
        {chunks.map((c, i) => (
          <Animated.View key={c.id} entering={FadeInDown.delay(Math.min(i, 8) * 40).springify()} exiting={FadeOut} layout={LinearTransition.springify()}>
            <View style={{ backgroundColor: c.id === focus ? colors.lime : colors.card, borderRadius: 18, padding: 14, marginBottom: spacing.sm, borderWidth: 1, borderColor: c.id === focus ? colors.ink : colors.border }}>
              <Text style={type.tiny}>
                {c.pageFrom ? (c.pageTo && c.pageTo !== c.pageFrom ? `Pages ${c.pageFrom}–${c.pageTo}` : `Page ${c.pageFrom}`) : `Part ${c.position + 1}`}
                {c.heading ? ` · ${c.heading}` : ''}
              </Text>
              <Text style={[type.small, { color: colors.ink, marginTop: 4 }]} numberOfLines={c.id === focus ? undefined : 6}>{c.id === focus ? c.content : c.preview}</Text>
            </View>
          </Animated.View>
        ))}
      </Section>

      {d.canEdit ? (
        <>
          <Button variant="outline" icon="refresh" title="Re-read document" onPress={() => reindex.mutate()} loading={reindex.isPending} disabled={d.status === 'PROCESSING'} style={{ marginTop: spacing.md }} />
          <Text style={[type.tiny, { textAlign: 'center', marginTop: 4 }]}>Re-read after adding an OpenAI key to switch on smart (meaning-based) search.</Text>
          <Button
            variant="ghost"
            icon="trash-outline"
            title="Delete document"
            style={{ marginTop: spacing.md }}
            onPress={() =>
              Alert.alert(`Delete ${d.title}?`, 'The AI will stop using it. Past answers keep their text.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() },
              ])
            }
          />
        </>
      ) : null}
    </Screen>
  );
}

/** "Goat Farm Guide · p.4" chips under an AI answer; tapping opens that passage. */
export function SourceChips({ sources, onOpen }: { sources: NonNullable<import('../api/types').AiMessage['sources']>; onOpen: (documentId: number, chunkId: number) => void }) {
  if (!sources.length) return null;
  return (
    <View style={{ marginTop: spacing.sm }}>
      <Text style={[type.tiny, { marginBottom: 4 }]}>From your knowledge base</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {sources.slice(0, 4).map((s) => (
          <PressableScale
            key={`${s.documentId}-${s.chunkId}`}
            onPress={() => onOpen(s.documentId, s.chunkId)}
            accessibilityLabel={`Open ${s.title}${s.page ? ` page ${s.page}` : ''}`}
            style={[styles.rowCenter, { backgroundColor: colors.soft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 240 }]}
          >
            <Icon name="book-outline" size={12} color={colors.ink} />
            <Text style={[type.tiny, { color: colors.ink, marginLeft: 4, fontWeight: '600' }]} numberOfLines={1}>
              {s.title}{s.page ? ` · p.${s.page}` : ''}
            </Text>
          </PressableScale>
        ))}
      </View>
    </View>
  );
}
