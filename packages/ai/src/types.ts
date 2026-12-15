export type AiMessage = { role: 'user' | 'assistant'; content: string };

export type AiRequest = {
  /** Fixed instructions for the model. Never put client data here. */
  system?: string;
  messages: AiMessage[];
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
};

export type AiUsage = { inputTokens: number; outputTokens: number };

export type AiResponse = { text: string; usage: AiUsage; model: string };

/** One adapter per kind of AI service. Everything else in FlowTest talks only to this. */
export interface AiProvider {
  readonly id: string;
  complete(req: AiRequest): Promise<AiResponse>;
}

export const PROVIDER_IDS = ['anthropic', 'openai-compatible'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ProviderConfig = {
  provider: ProviderId;
  model: string;
  /** Empty for a local model that needs no key. */
  apiKey?: string | undefined;
  /** Service address. Defaults to Anthropic's for `anthropic`; required for `openai-compatible`. */
  baseUrl?: string | undefined;
  /** Request time limit in milliseconds. */
  timeoutMs?: number | undefined;
};

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  anthropic: 'Anthropic (Claude)',
  'openai-compatible': 'OpenAI-compatible or local model',
};

export const DEFAULT_MODELS: Record<ProviderId, string> = {
  anthropic: 'claude-sonnet-5-5',
  'openai-compatible': '',
};

export const DEFAULT_BASE_URLS: Partial<Record<ProviderId, string>> = {
  anthropic: 'https://api.anthropic.com',
};
