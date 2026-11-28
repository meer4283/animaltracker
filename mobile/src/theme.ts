export const colors = {
  bg: '#F5F7F4',
  card: '#FFFFFF',
  text: '#1C2620',
  muted: '#6B7A70',
  border: '#E2E8E3',
  primary: '#2F7D4F',
  primarySoft: '#E3F1E8',
  accent: '#D98E2B',
  danger: '#C2413B',
  dangerSoft: '#FBE9E8',
  warning: '#B7791F',
  warningSoft: '#FDF3E1',
  info: '#2B6CB0',
  infoSoft: '#E6F0FA',
  white: '#FFFFFF',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };

export const type = {
  h1: { fontSize: 26, fontWeight: '700' as const, color: colors.text },
  h2: { fontSize: 20, fontWeight: '700' as const, color: colors.text },
  h3: { fontSize: 16, fontWeight: '600' as const, color: colors.text },
  body: { fontSize: 15, color: colors.text },
  small: { fontSize: 13, color: colors.muted },
};

export const riskColor = (risk?: string | null) =>
  ({ LOW: colors.primary, MEDIUM: colors.warning, HIGH: colors.danger, URGENT: colors.danger, CRITICAL: colors.danger }[risk || ''] ||
  colors.muted);
