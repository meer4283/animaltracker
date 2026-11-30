/**
 * Languages the assistant can speak. `code` is ISO-639-1 (also used as the
 * speech-to-text hint); `name` / `native` are shown in the app.
 */
export const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', rtl: false },
  { code: 'ur', name: 'Urdu', native: 'اردو', rtl: true },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', rtl: false },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ / پنجابی', rtl: false },
  { code: 'sd', name: 'Sindhi', native: 'سنڌي', rtl: true },
  { code: 'ps', name: 'Pashto', native: 'پښتو', rtl: true },
  { code: 'ar', name: 'Arabic', native: 'العربية', rtl: true },
  { code: 'fa', name: 'Persian', native: 'فارسی', rtl: true },
  { code: 'bn', name: 'Bengali', native: 'বাংলা', rtl: false },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili', rtl: false },
  { code: 'es', name: 'Spanish', native: 'Español', rtl: false },
  { code: 'fr', name: 'French', native: 'Français', rtl: false },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as [LanguageCode, ...LanguageCode[]];

export const languageName = (code?: string | null) => LANGUAGES.find((l) => l.code === code)?.name ?? 'English';

/** System-prompt line telling the model which language to answer in. */
export function replyLanguageRule(code?: string | null, { spoken = false } = {}) {
  const lang = LANGUAGES.find((l) => l.code === code);
  const spokenRule = spoken
    ? ' The answer will be read aloud: use short sentences, no lists, no symbols or abbreviations, write numbers and units as words where natural, and keep it under 120 words.'
    : '';
  if (!lang || lang.code === 'en') {
    return `Reply in English unless the user writes in another language, then reply in that language.${spokenRule}`;
  }
  return `Reply in ${lang.name} (${lang.native}) using its usual script, even if the question is in English. Keep medicine names, doses and units in their common form (e.g. "Albendazole", "10 ml") so the farmer can match product labels.${spokenRule}`;
}
