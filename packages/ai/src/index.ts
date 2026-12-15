import { AnthropicProvider } from './anthropic.js';
import { OpenAiCompatibleProvider } from './openai-compatible.js';
import type { AiProvider, ProviderConfig } from './types.js';

export * from './types.js';
export * from './errors.js';
export * from './redact.js';
export * from './structured.js';
export { FakeProvider } from './fake.js';
export { AnthropicProvider } from './anthropic.js';
export { OpenAiCompatibleProvider } from './openai-compatible.js';

/** Add a new service here (and to PROVIDER_IDS) to support another provider. */
export function createProvider(cfg: ProviderConfig): AiProvider {
  return cfg.provider === 'anthropic'
    ? new AnthropicProvider(cfg)
    : new OpenAiCompatibleProvider(cfg);
}
export * from './prompts.js';
