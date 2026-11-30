/** Shared shapes for the AI provider router (Anthropic content-block format). */
export type ProviderKey = 'anthropic' | 'openai';
export type Effort = 'low' | 'medium' | 'high';

export type TextBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } };
export type ImageBlock = { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };
export type ContentBlock = TextBlock | ImageBlock;
export type AiMessage = { role: 'user' | 'assistant'; content: string | ContentBlock[] };

export type AiRequest = {
  system: TextBlock[];
  messages: AiMessage[];
  maxTokens?: number;
  effort?: Effort;
  /** Structured output: JSON schema the answer must follow. */
  format?: { name: string; schema: Record<string, unknown> };
};

export type AiUsage = { inputTokens: number | null; outputTokens: number | null };
export type AiResult = { text: string; truncated: boolean; provider: ProviderKey; model: string; usage: AiUsage };

export interface AiProvider {
  key: ProviderKey;
  name: string;
  readonly model: string;
  isEnabled(): boolean;
  complete(req: AiRequest): Promise<AiResult>;
  isRetryable(err: unknown): boolean;
}
