import type { AiMessageRole } from '@prisma/client';
import { complete } from './client';
import type { AiMessage, TextBlock } from './types';
import type { ExpertKey } from './experts';
import { replyLanguageRule } from './languages';
import { systemPromptFor } from './experts';
import { buildAnimalContext, contextToText } from './context';
import { prisma } from '../../lib/prisma';
import { weatherNoteForAnimal } from '../weather';

const MAX_HISTORY = 40;

/**
 * Generate the expert's reply for a conversation.
 * history: [{ role: 'USER'|'ASSISTANT', content }] oldest first (excluding the new message).
 */
export type ReplyInput = {
  expert: ExpertKey;
  animalId?: number | null;
  history: { role: AiMessageRole; content: string }[];
  userMessage: string;
  provider?: string | null;
  /** ISO-639-1 code of the user's language. */
  language?: string | null;
  /** Answer will be spoken (voice assistant): short, no lists. */
  spoken?: boolean;
};

async function replyAsExpert({ expert, animalId, history, userMessage, provider, language, spoken = false }: ReplyInput) {
  const system: TextBlock[] = [{ type: 'text', text: systemPromptFor(expert), cache_control: { type: 'ephemeral' } }];
  if (animalId) {
    const snapshot = await buildAnimalContext(animalId);
    if (snapshot) system.push({ type: 'text', text: contextToText(snapshot) });
    // Local forecast + this animal's heat/cold stress (skipped if no farm location).
    const animal = await prisma.animal.findUnique({ where: { id: animalId }, select: { ownerId: true, species: true, dateOfBirth: true } });
    const weather = animal ? await weatherNoteForAnimal(animal) : null;
    if (weather) system.push({ type: 'text', text: `Local weather at the farm (next 3 days, with this animal's heat/cold stress level):\n${JSON.stringify(weather)}` });
  } else {
    system.push({ type: 'text', text: 'No specific animal is selected; answer generally and ask for species, age and weight if they matter.' });
  }

  // Language goes last so the cached prefix (persona + record) stays shared.
  system.push({ type: 'text', text: replyLanguageRule(language, { spoken }) });

  // The API requires alternating turns starting with the user.
  const trimmed = history.slice(-MAX_HISTORY);
  while (trimmed.length && trimmed[0].role !== 'USER') trimmed.shift();
  const messages: AiMessage[] = trimmed.map((m) => ({ role: m.role === 'USER' ? 'user' : 'assistant', content: m.content }));
  messages.push({ role: 'user', content: userMessage });

  return complete({ system, messages, maxTokens: spoken ? 2000 : 16000, effort: spoken ? 'low' : 'medium' }, { provider });
}

export { replyAsExpert };
