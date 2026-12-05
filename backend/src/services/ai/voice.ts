/**
 * Voice assistant I/O (OpenAI audio API; Anthropic has no speech API):
 *   transcribe()  speech -> text, with a language hint and farm keywords
 *                 (animal and medicine names) so names come out right
 *   speak()       text -> mp3 file under uploads/voice/<userId>/
 * Requires OPENAI_API_KEY. The reply itself can come from either provider.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import OpenAI from 'openai';
import env from '../../config/env';
import { AppError, unavailable } from '../../lib/errors';
import { UPLOAD_ROOT, publicUrl } from '../../middleware/upload';
import { languageName } from './languages';

let client: OpenAI | null = null;
const getClient = () => (client ??= new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 2, timeout: 120_000 }));

export const isVoiceEnabled = () => Boolean(env.OPENAI_API_KEY);
const assertVoice = () => {
  if (!isVoiceEnabled()) throw unavailable('Voice needs OPENAI_API_KEY on the server (speech-to-text and text-to-speech)');
};

/** Turn OpenAI audio errors into messages the app can show (instead of a bare 500). */
async function audioCall<T>(what: 'transcribe' | 'speak', fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof OpenAI.APIError)) throw err;
    const status = err.status ?? 0;
    const label = what === 'transcribe' ? 'Speech-to-text' : 'Read-aloud';
    if (status === 401 || status === 403) throw new AppError(503, `${label} is not available: the server's OpenAI key was rejected`, 'VOICE_UNAVAILABLE');
    if (status === 429) throw Object.assign(new AppError(429, 'The voice service is busy. Try again in a minute.', 'VOICE_RATE_LIMITED'), { retryable: true });
    if (status === 400 || status === 413 || status === 415) throw new AppError(400, `${label} could not use this recording. Try again and speak clearly.`, 'VOICE_BAD_AUDIO');
    throw Object.assign(new AppError(502, `${label} failed. Try again.`, 'VOICE_FAILED'), { retryable: status >= 500 || status === 408 });
  }
}

/** Speech -> text. `language` is ISO-639-1 (e.g. "ur"); keywords guide spelling. */
export async function transcribe(filePath: string, { language, keywords = [] }: { language?: string | null; keywords?: string[] } = {}) {
  assertVoice();
  const model = env.OPENAI_TRANSCRIBE_MODEL;
  const result = await audioCall('transcribe', () =>
    getClient().audio.transcriptions.create({
      file: fs.createReadStream(filePath),
      model,
      ...(language && { language }),
      // Only the newest transcription model takes keyword hints.
      ...(model === 'gpt-transcribe' && keywords.length && { keywords: keywords.slice(0, 50) }),
    }),
  );
  const text = (result.text || '').trim();
  if (!text) throw new AppError(422, "Couldn't hear anything. Tap the mic, speak a little longer, then tap stop.", 'EMPTY_AUDIO');
  return text;
}

/** Text -> mp3 saved for the user; returns the public URL. */
export async function speak(text: string, { userId, language }: { userId: number; language?: string | null }) {
  assertVoice();
  const response = await audioCall('speak', () =>
    getClient().audio.speech.create({
      model: env.OPENAI_TTS_MODEL,
      voice: env.OPENAI_TTS_VOICE,
      input: plainText(text).slice(0, 4000),
      instructions: `Speak ${languageName(language)} naturally, like a calm, friendly vet talking to a farmer. Pronounce medicine names clearly.`,
      response_format: 'mp3',
    }),
  );
  const dir = path.join(UPLOAD_ROOT, 'voice', String(userId));
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.mp3`);
  await fs.promises.writeFile(file, Buffer.from(await response.arrayBuffer()));
  return publicUrl(file);
}

/** Markdown -> words to read aloud (no "#", "*", pipes or link targets). */
export function plainText(md: string) {
  return md
    .replace(/```[\s\S]*?```/g, (b) => b.replace(/```\w*/g, ''))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]{0,3}#{1,6}\s+/gm, '')
    .replace(/^[ \t]*>\s?/gm, '')
    .replace(/^[ \t]*\|?\s*:?-{3,}.*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_l, cells: string) => cells.split('|').map((c) => c.trim()).filter(Boolean).join(', '))
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[ \t]*[-*+]\s+/gm, '')
    .replace(/^[ \t]*-{3,}[ \t]*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

