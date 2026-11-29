import React, { createContext, useContext, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { aiApi } from '../api/endpoints';
import type { AiProviderInfo, AiProviderKey } from '../api/types';
import { colors, spacing, type } from '../theme';
import { SegmentTabs } from './UI';

export const PROVIDER_LABEL: Record<AiProviderKey, string> = { anthropic: 'Claude', openai: 'OpenAI' };

type Ctx = { provider: AiProviderKey | null; setProvider: (p: AiProviderKey) => void; providers: AiProviderInfo[] };
const ProviderContext = createContext<Ctx>({ provider: null, setProvider: () => {}, providers: [] });

/** Remembers the user's AI provider choice for this session (defaults to the server default). */
export function ProviderProvider({ children }: { children: React.ReactNode }) {
  const [chosen, setChosen] = useState<AiProviderKey | null>(null);
  const q = useQuery({ queryKey: ['experts'], queryFn: aiApi.experts, staleTime: 5 * 60_000 });
  const providers = useMemo(() => q.data?.providers || [], [q.data]);
  const fallback = providers.find((p) => p.default)?.key ?? null;
  const value = useMemo(() => ({ provider: chosen ?? fallback, setProvider: setChosen, providers }), [chosen, fallback, providers]);
  return <ProviderContext.Provider value={value}>{children}</ProviderContext.Provider>;
}

export const useAiProvider = () => useContext(ProviderContext);

/** Segmented "Claude | OpenAI" switch; unconfigured providers are shown but marked. */
export function ProviderSwitch({ compact }: { compact?: boolean }) {
  const { provider, setProvider, providers } = useAiProvider();
  if (!providers.length) return null;
  // With no key configured both show as "off"; keep the switch visible so the choice is discoverable.
  const value = provider ?? providers[0].key;
  const enabled = providers.filter((p) => p.enabled);
  const current = providers.find((p) => p.key === value);
  return (
    <View style={{ marginBottom: compact ? 0 : spacing.lg }}>
      <SegmentTabs
        scrollable={false}
        options={providers.map((p) => p.key)}
        value={value}
        onChange={(k) => providers.find((p) => p.key === k)?.enabled && setProvider(k)}
        labels={Object.fromEntries(providers.map((p) => [p.key, `${PROVIDER_LABEL[p.key]}${p.enabled ? '' : ' · off'}`]))}
      />
      {!compact && current ? (
        <Text style={[type.tiny, { marginTop: 6, marginLeft: 6 }]}>
          {current.model}
          {enabled.length > 1 ? ' · falls back to the other provider if unavailable' : ''}
        </Text>
      ) : null}
    </View>
  );
}

/** Tiny "Claude · model" caption for AI answers. */
export function ProviderTag({ provider, model }: { provider?: AiProviderKey | null; model?: string | null }) {
  if (!provider) return null;
  return (
    <Text style={[type.tiny, { color: colors.faint, marginTop: 6 }]}>
      {PROVIDER_LABEL[provider]}{model ? ` · ${model}` : ''}
    </Text>
  );
}
