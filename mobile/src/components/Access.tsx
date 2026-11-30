import React from 'react';
import { Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { animalsApi } from '../api/endpoints';
import type { Permission } from '../api/types';
import { colors, radius, spacing, type } from '../theme';
import { Icon } from './Icon';
import { ROLE_INFO } from './AuthInputs';

/**
 * What the signed-in user may do with an animal (own herd = everything).
 * Reads the cached animal detail, so it costs no extra request on detail
 * screens. The server enforces the same rules; this only hides buttons.
 */
export function useAnimalAccess(animalId?: number) {
  const q = useQuery({
    queryKey: ['animal', animalId],
    queryFn: () => animalsApi.get(animalId!),
    enabled: !!animalId,
    staleTime: 30_000,
  });
  const access = q.data?.animal.access;
  const can = (perm: Permission) => (access ? access.permissions.includes(perm) : true);
  return { access, can, shared: !!q.data?.animal.shared, owner: q.data?.animal.owner };
}

/** Strip shown on shared animals: whose herd it is and your role. */
export function SharedBanner({ animalId }: { animalId: number }) {
  const { access, shared, owner } = useAnimalAccess(animalId);
  if (!shared || !access) return null;
  const info = ROLE_INFO[access.role];
  const readOnly = !access.permissions.includes('edit');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: readOnly ? colors.soft : colors.lavender, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.lg }}>
      <Icon name={readOnly ? 'eye-outline' : 'people-outline'} size={18} />
      <Text style={[type.small, { color: colors.text, marginLeft: spacing.sm, flex: 1 }]}>
        Shared by <Text style={{ fontWeight: '700' }}>{owner?.name}</Text> · you're a <Text style={{ fontWeight: '700' }}>{info.label.toLowerCase()}</Text>
        {readOnly ? ' (view only)' : ''}
      </Text>
    </View>
  );
}
