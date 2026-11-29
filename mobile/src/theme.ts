/**
 * Design tokens - soft pastel surfaces, black ink actions, big mixed-weight type.
 */
export const colors = {
  bg: '#F6F6F3',
  dot: '#DADAD4',
  card: '#FFFFFF',
  ink: '#141414',
  text: '#141414',
  muted: '#8C8C88',
  faint: '#B9B9B4',
  border: '#E9E9E5',
  soft: '#EFEFEB',
  white: '#FFFFFF',

  // Pastel surfaces
  pink: '#F8D7D2',
  lime: '#EEF6D2',
  peach: '#FCDDC7',
  lavender: '#E8EAFC',
  sky: '#E2EDF2',
  mint: '#D8EADF',
  blush: '#FBE6EA',

  // Strong fills (bars, meters)
  lavenderStrong: '#A8B3F4',
  skyStrong: '#BCD0D6',
  pinkStrong: '#F7C4D2',
  limeStrong: '#C9E48A',
  peachStrong: '#F6B98E',

  // Status
  primary: '#141414',
  primarySoft: '#EFEFEB',
  success: '#2F9E62',
  successSoft: '#DDF3E6',
  danger: '#E0483E',
  dangerSoft: '#FCE3E1',
  warning: '#D9912B',
  warningSoft: '#FCEFD9',
  info: '#4A63D9',
  infoSoft: '#E8EAFC',
  accent: '#D9912B',
};

export type Tone = 'pink' | 'lime' | 'peach' | 'lavender' | 'sky' | 'mint' | 'blush' | 'white';
export const TONES: Tone[] = ['lavender', 'pink', 'lime', 'peach', 'sky', 'mint'];
export const toneAt = (i: number): Tone => TONES[i % TONES.length];
export const toneStrong: Record<Tone, string> = {
  pink: colors.pinkStrong,
  lime: colors.limeStrong,
  peach: colors.peachStrong,
  lavender: colors.lavenderStrong,
  sky: colors.skyStrong,
  mint: '#A9D3B8',
  blush: colors.pinkStrong,
  white: colors.faint,
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 12, md: 18, lg: 24, xl: 32, pill: 999 };

export const type = {
  display: { fontSize: 40, lineHeight: 42, fontWeight: '700' as const, color: colors.text, letterSpacing: -1.2 },
  h1: { fontSize: 30, lineHeight: 34, fontWeight: '700' as const, color: colors.text, letterSpacing: -0.8 },
  h2: { fontSize: 22, lineHeight: 26, fontWeight: '700' as const, color: colors.text, letterSpacing: -0.4 },
  h3: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const, color: colors.text, letterSpacing: -0.2 },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
  small: { fontSize: 13, lineHeight: 18, color: colors.muted },
  tiny: { fontSize: 11, lineHeight: 14, color: colors.muted },
  number: { fontSize: 46, lineHeight: 50, fontWeight: '700' as const, color: colors.text, letterSpacing: -1.5 },
};

export const shadow = {
  shadowColor: '#000',
  shadowOpacity: 0.06,
  shadowRadius: 18,
  shadowOffset: { width: 0, height: 8 },
  elevation: 3,
};

export const riskColor = (risk?: string | null) =>
  ({ LOW: colors.success, MEDIUM: colors.warning, HIGH: colors.danger, URGENT: colors.danger, CRITICAL: colors.danger }[risk || ''] ||
  colors.muted);
