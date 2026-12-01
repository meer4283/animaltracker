/**
 * Shared media helpers: pick a photo / video, show it full screen, and open
 * expense slips (images in the viewer, PDFs in the system viewer).
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Modal, PermissionsAndroid, Platform, Pressable, StatusBar, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Video from 'react-native-video';
import { launchCamera, launchImageLibrary, type Asset, type ImagePickerResponse } from 'react-native-image-picker';
import { Icon } from './Icon';
import { colors, spacing } from '../theme';
import { mediaUri } from '../config';
import type { UploadFile } from '../api/endpoints';

export type PickKind = 'photo' | 'video' | 'mixed';
export interface Picked {
  file: UploadFile;
  isVideo: boolean;
  durationSec?: number;
}

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', '3gp': 'video/3gpp', webm: 'video/webm',
};

/** Some Android pickers leave `type` empty; work it out from the file name. */
function toPicked(asset: Asset): Picked | null {
  if (!asset.uri) return null;
  const name = asset.fileName || asset.uri.split('/').pop() || `media-${Date.now()}`;
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  let type = asset.type || EXT_MIME[ext] || '';
  if (!type) type = asset.duration ? 'video/mp4' : 'image/jpeg';
  const isVideo = type.startsWith('video/');
  return { file: { uri: asset.uri, type, name }, isVideo, durationSec: isVideo ? asset.duration ?? undefined : undefined };
}

const openSettings = () => Linking.openSettings().catch(() => {});

function handle(res: ImagePickerResponse): Picked | null {
  if (res.didCancel) return null;
  if (res.errorCode === 'camera_unavailable') {
    Alert.alert('No camera', 'This device has no camera available. Choose a photo from the library instead.');
    return null;
  }
  if (res.errorCode === 'permission') {
    Alert.alert('Permission needed', 'Allow camera and photo access for Animal Tracker in Settings.', [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open Settings', onPress: openSettings },
    ]);
    return null;
  }
  if (res.errorCode) {
    Alert.alert('Could not open', res.errorMessage || 'Try again.');
    return null;
  }
  const a = res.assets?.[0];
  return a ? toPicked(a) : null;
}

/**
 * Android: the app declares CAMERA in its manifest, so Android requires asking
 * for it before the camera can open (the picker library doesn't ask itself).
 */
async function cameraAllowed(): Promise<boolean> {
  if (Platform.OS !== 'android') return true; // iOS asks on first use
  const perm = PermissionsAndroid.PERMISSIONS.CAMERA;
  if (await PermissionsAndroid.check(perm)) return true;
  const res = await PermissionsAndroid.request(perm, {
    title: 'Camera',
    message: 'Allow the camera to take photos and videos of your animals, stock and receipts.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not now',
  });
  if (res === PermissionsAndroid.RESULTS.GRANTED) return true;
  if (res === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
    Alert.alert('Camera is off', 'Turn on the camera for Animal Tracker in Settings.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: openSettings },
    ]);
  }
  return false;
}

/** Open the camera or library. Videos are capped at 2 minutes from the camera. */
export async function pickMedia(source: 'camera' | 'library', kind: PickKind = 'photo'): Promise<Picked | null> {
  const common = { quality: 0.8 as const, maxWidth: 1600, maxHeight: 1600, videoQuality: 'medium' as const, formatAsMp4: true };
  if (source === 'camera') {
    if (!(await cameraAllowed())) return null;
    return handle(await launchCamera({ ...common, mediaType: kind === 'mixed' ? 'photo' : kind, durationLimit: 120, saveToPhotos: false }));
  }
  return handle(await launchImageLibrary({ ...common, mediaType: kind, selectionLimit: 1 }));
}

/**
 * iOS can't show the picker while the alert that asked "Camera or library?" is
 * still closing: it silently does nothing. Wait for the alert to finish first.
 */
const afterAlert = (fn: () => void) => setTimeout(fn, Platform.OS === 'ios' ? 500 : 0);

/** Ask "Camera / Library" and return the picked file. */
export function askForMedia(title: string, kind: PickKind = 'photo', extra: { text: string; onPress: () => void; destructive?: boolean }[] = []) {
  return new Promise<Picked | null>((resolve) => {
    const isVid = kind === 'video';
    Alert.alert(title, undefined, [
      { text: isVid ? 'Record video' : 'Take photo', onPress: () => afterAlert(() => pickMedia('camera', kind).then(resolve)) },
      { text: 'Choose from library', onPress: () => afterAlert(() => pickMedia('library', kind).then(resolve)) },
      ...extra.map((e) => ({ text: e.text, style: e.destructive ? ('destructive' as const) : ('default' as const), onPress: () => { e.onPress(); resolve(null); } })),
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ]);
  });
}

export const isPdf = (url?: string | null, mime?: string | null) => mime === 'application/pdf' || /\.pdf($|\?)/i.test(url ?? '');

export const fmtDuration = (sec?: number | null) => {
  if (sec == null) return '';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export interface ViewerItem {
  url: string;
  kind: 'image' | 'video';
  title?: string;
  subtitle?: string;
}

/** Full-screen photo / video viewer with optional actions under it. */
export function MediaViewer({
  item,
  onClose,
  actions = [],
}: {
  item: ViewerItem | null;
  onClose: () => void;
  actions?: { label: string; icon: React.ComponentProps<typeof Icon>['name']; onPress: () => void; danger?: boolean }[];
}) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const uri = mediaUri(item?.url);
  // Reset per item, before the media starts loading (Modal's onShow can fire after onLoad).
  useEffect(() => {
    setLoading(true);
    setFailed(false);
  }, [uri]);

  return (
    <Modal visible={!!item} animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ paddingTop: insets.top + 6, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', zIndex: 2 }}>
          <View style={{ flex: 1 }}>
            {item?.title ? <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }} numberOfLines={1}>{item.title}</Text> : null}
            {item?.subtitle ? <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13 }} numberOfLines={1}>{item.subtitle}</Text> : null}
          </View>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={22} color="#fff" />
          </Pressable>
        </View>

        <View style={{ flex: 1, justifyContent: 'center' }}>
          {item && uri && item.kind === 'image' ? (
            <Image source={{ uri }} style={{ flex: 1 }} resizeMode="contain" onLoadEnd={() => setLoading(false)} onError={() => { setLoading(false); setFailed(true); }} />
          ) : null}
          {item && uri && item.kind === 'video' ? (
            <Video
              source={{ uri }}
              style={{ flex: 1 }}
              controls
              resizeMode="contain"
              onLoad={() => setLoading(false)}
              onError={() => { setLoading(false); setFailed(true); }}
              ignoreSilentSwitch="ignore"
            />
          ) : null}
          {loading && !failed ? <ActivityIndicator color="#fff" style={{ position: 'absolute', alignSelf: 'center' }} /> : null}
          {failed ? (
            <Text style={{ color: '#fff', textAlign: 'center', position: 'absolute', alignSelf: 'center', padding: spacing.xl }}>
              Could not load this {item?.kind === 'video' ? 'video' : 'image'}. Check the connection to the server.
            </Text>
          ) : null}
        </View>

        {actions.length ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingTop: spacing.md, paddingBottom: insets.bottom + spacing.md }}>
            {actions.map((a) => (
              <Pressable key={a.label} onPress={a.onPress} style={{ alignItems: 'center', minWidth: 72 }} accessibilityRole="button" accessibilityLabel={a.label}>
                <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={a.icon} size={21} color={a.danger ? colors.danger : '#fff'} />
                </View>
                <Text style={{ color: a.danger ? colors.danger : '#fff', fontSize: 12, marginTop: 6 }}>{a.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <View style={{ height: insets.bottom + spacing.md }} />
        )}
      </View>
    </Modal>
  );
}

/** Open a slip: PDFs go to the system viewer, images to the in-app viewer. */
export function openReceipt(url: string, mime: string | null | undefined, showImage: (item: ViewerItem) => void, title = 'Receipt') {
  const uri = mediaUri(url)!;
  if (isPdf(url, mime)) {
    Linking.openURL(uri).catch(() => Alert.alert('Could not open', 'No app can open this PDF.'));
    return;
  }
  showImage({ url, kind: 'image', title });
}
