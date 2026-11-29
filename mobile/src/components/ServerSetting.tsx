import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { DEFAULT_API_URL, getApiUrl, normalizeApiUrl, setApiUrl } from '../config';
import { colors, spacing, type } from '../theme';
import { Button, Field, PressableScale, styles } from './UI';
import { Icon } from './Icon';

/** Ping /health so a wrong address is caught before it is saved. */
async function check(url: string) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(`${normalizeApiUrl(url)}/health`, { signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

/** Compact "Server" row on the login screen; expands to edit the API address. */
export default function ServerSetting() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(getApiUrl());
  const [shown, setShown] = useState(getApiUrl());
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    const target = value ? normalizeApiUrl(value) : DEFAULT_API_URL;
    const ok = await check(target);
    setBusy(false);
    if (!ok) {
      Alert.alert('Server not reachable', `Could not reach ${target}/health.\n\nIs the API running, and is this phone on the same network?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save anyway', onPress: () => apply(value) },
      ]);
      return;
    }
    await apply(value);
  };
  const apply = async (value: string | null) => {
    const saved = await setApiUrl(value);
    setShown(saved);
    setUrl(saved);
    setOpen(false);
  };

  return (
    <View style={{ marginTop: spacing.xl }}>
      <PressableScale onPress={() => setOpen((o) => !o)} style={[styles.rowCenter, { alignSelf: 'center', backgroundColor: colors.card, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: colors.border }]}>
        <Icon name="server-outline" size={14} color={colors.muted} />
        <Text style={[type.tiny, { marginLeft: 6 }]} numberOfLines={1}>{shown.replace(/^https?:\/\//, '')}</Text>
        <Icon name={open ? 'chevron-up' : 'create-outline'} size={14} color={colors.muted} style={{ marginLeft: 6 }} />
      </PressableScale>
      {open ? (
        <Animated.View entering={FadeInDown.springify()} exiting={FadeOutUp} style={{ marginTop: spacing.lg }}>
          <Field
            label="API server address"
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="http://192.168.1.20:4000"
          />
          <View style={styles.row}>
            <Button small title="Test & save" icon="checkmark" loading={busy} onPress={() => save(url)} style={{ flex: 1 }} />
            <Button small variant="outline" title="Reset" onPress={() => save(null)} />
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}
