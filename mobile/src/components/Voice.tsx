/**
 * Voice assistant pieces: record a question (tap to start, tap to send),
 * play spoken answers, and a speaker button for any AI answer.
 * Recording: react-native-nitro-sound (m4a on iOS, aac/mp4 on Android).
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, Linking, PermissionsAndroid, Platform, Pressable, Text, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { createSound } from 'react-native-nitro-sound';
import { Icon } from './Icon';
import { colors, spacing, type } from '../theme';
import { mediaUri } from '../config';
import { aiApi, type UploadFile } from '../api/endpoints';
import { errorMessage } from '../api/client';

const MAX_SECONDS = 60;

// One recorder and one player for the whole app.
const recorder = createSound();
const player = createSound();

// ---------------------------------------------------------------- playback
let nowPlaying: string | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

export async function stopPlayback() {
  if (!nowPlaying) return;
  nowPlaying = null;
  emit();
  player.removePlaybackEndListener();
  await player.stopPlayer().catch(() => {});
}

/** Play an answer's mp3. Playing the same one again stops it. */
export async function playAudio(url: string) {
  const uri = mediaUri(url)!;
  const same = nowPlaying === uri;
  await stopPlayback();
  if (same) return;
  nowPlaying = uri;
  emit();
  player.addPlaybackEndListener(() => {
    nowPlaying = null;
    emit();
    player.removePlaybackEndListener();
  });
  try {
    await player.startPlayer(uri);
  } catch (e) {
    nowPlaying = null;
    emit();
    Alert.alert('Could not play', errorMessage(e));
  }
}

export function useNowPlaying() {
  return useSyncExternalStore(subscribe, () => nowPlaying);
}

/** Speaker button on an AI answer: plays the cached mp3, or asks the server to read it. */
export function SpeakButton({ messageId, audioUrl, onAudio }: { messageId: number; audioUrl?: string | null; onAudio?: (url: string) => void }) {
  const playing = useNowPlaying();
  const [loading, setLoading] = useState(false);
  const active = !!audioUrl && playing === mediaUri(audioUrl);
  const onPress = async () => {
    if (audioUrl) return playAudio(audioUrl);
    setLoading(true);
    try {
      const url = await aiApi.speak(messageId);
      onAudio?.(url);
      await playAudio(url);
    } catch (e) {
      Alert.alert('Read aloud', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  return (
    <Pressable onPress={onPress} disabled={loading || messageId < 0} hitSlop={10} accessibilityRole="button" accessibilityLabel={active ? 'Stop reading' : 'Read answer aloud'} style={[{ flexDirection: 'row', alignItems: 'center', marginTop: 8, alignSelf: 'flex-start' }]}>
      {loading ? <ActivityIndicator size="small" color={colors.muted} /> : <Icon name={active ? 'stop-circle-outline' : 'volume-medium-outline'} size={18} color={active ? colors.ink : colors.muted} />}
      <Text style={[type.tiny, { marginLeft: 4 }]}>{active ? 'Stop' : loading ? 'Preparing voice…' : 'Listen'}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- recording
async function micAllowed() {
  if (Platform.OS !== 'android') return true; // iOS asks on first use (NSMicrophoneUsageDescription)
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Microphone',
    message: 'Allow the microphone so you can ask the assistant by voice.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not now',
  });
  if (res === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
    Alert.alert('Microphone is off', 'Turn on the microphone for Animal Tracker in Settings.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
  }
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export type RecState = 'idle' | 'recording' | 'sending';

/**
 * Tap to start, tap again to send. Calls onRecorded with the audio file; the
 * promise it returns keeps the button in "sending" until the answer is back.
 */
export function useRecorder(onRecorded: (file: UploadFile) => Promise<unknown>) {
  const [state, setState] = useState<RecState>('idle');
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0); // 0..1 loudness for the animation
  const stateRef = useRef<RecState>('idle');
  // Latest callback (it closes over the current conversation id).
  const cb = useRef(onRecorded);
  cb.current = onRecorded;
  const set = (s: RecState) => {
    stateRef.current = s;
    setState(s);
  };

  const stop = async (send = true) => {
    if (stateRef.current !== 'recording') return;
    stateRef.current = 'sending'; // blocks a second stop (auto-stop ticks, double taps)
    recorder.removeRecordBackListener();
    let path = '';
    try {
      path = await recorder.stopRecorder();
    } catch {
      /* ignore */
    }
    setLevel(0);
    if (!send || !path || path.startsWith('recorder already')) return set('idle');
    const uri = path.startsWith('file://') ? path : `file://${path}`;
    const ext = Platform.OS === 'ios' ? 'm4a' : 'mp4';
    set('sending');
    try {
      await cb.current({ uri, type: Platform.OS === 'ios' ? 'audio/m4a' : 'audio/mp4', name: `question-${Date.now()}.${ext}` });
    } finally {
      set('idle');
    }
  };

  const starting = useRef(false);
  const start = async () => {
    // A second tap while the mic is still opening must not start it twice.
    if (stateRef.current !== 'idle' || starting.current) return;
    starting.current = true;
    try {
      await begin();
    } finally {
      starting.current = false;
    }
  };
  const begin = async () => {
    if (!(await micAllowed())) return;
    await stopPlayback();
    setSecs(0);
    recorder.addRecordBackListener((e) => {
      const s = Math.floor(e.currentPosition / 1000);
      setSecs(s);
      if (e.currentMetering != null) setLevel(Math.max(0, Math.min(1, (e.currentMetering + 50) / 50)));
      if (s >= MAX_SECONDS) stop(true);
    });
    try {
      // Mono AAC speech quality: small uploads, good enough for transcription.
      await recorder.startRecorder(undefined, { AudioQuality: 'low', AudioChannels: 1, AudioSamplingRate: 22050, AudioEncodingBitRate: 64000, AVModeIOS: 'spokenAudio', AVFormatIDKeyIOS: 'aac', AVNumberOfChannelsKeyIOS: 1 }, true);
      set('recording');
    } catch (e) {
      recorder.removeRecordBackListener();
      Alert.alert('Could not record', errorMessage(e));
    }
  };

  // Don't leave the mic on when the screen closes.
  useEffect(
    () => () => {
      if (stateRef.current === 'recording') {
        recorder.removeRecordBackListener();
        recorder.stopRecorder().catch(() => {});
      }
    },
    [],
  );

  return { state, secs, level, start, stop, toggle: () => (stateRef.current === 'recording' ? stop(true) : start()) };
}

/** Round mic button that pulses with your voice while recording. */
export function MicButton({ rec, size = 52 }: { rec: ReturnType<typeof useRecorder>; size?: number }) {
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (rec.state === 'recording') pulse.value = withRepeat(withSequence(withTiming(1.25, { duration: 700 }), withTiming(1, { duration: 700 })), -1);
    else {
      cancelAnimation(pulse);
      pulse.value = withSpring(1);
    }
  }, [rec.state, pulse]);
  const level = useSharedValue(0);
  useEffect(() => {
    level.value = withTiming(rec.level, { duration: 120 });
  }, [rec.level, level]);
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value + level.value * 0.35 }], opacity: rec.state === 'recording' ? 0.35 : 0 }));
  const recording = rec.state === 'recording';
  return (
    <Pressable
      onPress={rec.toggle}
      disabled={rec.state === 'sending'}
      accessibilityRole="button"
      accessibilityLabel={recording ? 'Stop and send voice question' : 'Ask by voice'}
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: colors.danger }, ring]} />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: recording ? colors.danger : colors.card, borderWidth: recording ? 0 : 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
        {rec.state === 'sending' ? <ActivityIndicator color={colors.ink} /> : <Icon name={recording ? 'stop' : 'mic-outline'} size={22} color={recording ? colors.white : colors.ink} />}
      </View>
    </Pressable>
  );
}

/** Strip shown above the input while recording / waiting for the answer. */
export function RecordingBar({ rec, onCancel }: { rec: ReturnType<typeof useRecorder>; onCancel: () => void }) {
  if (rec.state === 'idle') return null;
  const left = MAX_SECONDS - rec.secs;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: 18, backgroundColor: rec.state === 'recording' ? colors.dangerSoft : colors.soft }}>
      <Icon name={rec.state === 'recording' ? 'radio-button-on' : 'sparkles-outline'} size={14} color={rec.state === 'recording' ? colors.danger : colors.ink} />
      <Text style={[type.small, { flex: 1, marginLeft: 8, color: colors.ink }]}>
        {rec.state === 'recording' ? `Listening… ${Math.floor(rec.secs / 60)}:${String(rec.secs % 60).padStart(2, '0')}${left <= 10 ? ` · ${left}s left` : ''} · tap stop to send` : 'Understanding your question…'}
      </Text>
      {rec.state === 'recording' ? (
        <Pressable onPress={onCancel} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel recording">
          <Text style={[type.small, { fontWeight: '700', color: colors.ink }]}>Cancel</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Answers in Urdu / Arabic / Sindhi / Pashto / Persian read right-to-left. */
export const isRtlText = (s: string) => /[֐-ࣿ]/.test(s.slice(0, 80));
