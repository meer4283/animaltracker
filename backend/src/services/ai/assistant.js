const { complete } = require('./client');
const { systemPromptFor } = require('./experts');
const { buildAnimalContext, contextToText } = require('./context');

const MAX_HISTORY = 40;

/**
 * Generate the expert's reply for a conversation.
 * history: [{ role: 'USER'|'ASSISTANT', content }] oldest first (excluding the new message).
 */
async function replyAsExpert({ expert, animalId, history, userMessage, provider }) {
  const system = [{ type: 'text', text: systemPromptFor(expert), cache_control: { type: 'ephemeral' } }];
  if (animalId) {
    const snapshot = await buildAnimalContext(animalId);
    if (snapshot) system.push({ type: 'text', text: contextToText(snapshot) });
  } else {
    system.push({ type: 'text', text: 'No specific animal is selected; answer generally and ask for species, age and weight if they matter.' });
  }

  // The API requires alternating turns starting with the user.
  const trimmed = history.slice(-MAX_HISTORY);
  while (trimmed.length && trimmed[0].role !== 'USER') trimmed.shift();
  const messages = trimmed.map((m) => ({ role: m.role === 'USER' ? 'user' : 'assistant', content: m.content }));
  messages.push({ role: 'user', content: userMessage });

  return complete({ system, messages, maxTokens: 16000, effort: 'medium' }, { provider });
}

module.exports = { replyAsExpert };
