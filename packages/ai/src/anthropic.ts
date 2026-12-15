import { z } from 'zod';
import { AiError } from './errors.js';
import { joinUrl, postJson } from './http.js';
import {
  DEFAULT_BASE_URLS,
  type AiProvider,
  type AiRequest,
  type ProviderConfig,
} from './types.js';

const Answer = z.object({
  model: z.string().optional(),
  stop_reason: z.string().nullish(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }).optional(),
});

export class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic';
  constructor(private readonly cfg: ProviderConfig) {}

  async complete(req: AiRequest) {
    if (!this.cfg.apiKey)
      throw new AiError('not_configured', 'Add an Anthropic API key in Settings, then AI.');
    const raw = await postJson(
      joinUrl(this.cfg.baseUrl || DEFAULT_BASE_URLS.anthropic!, '/v1/messages'),
      { 'x-api-key': this.cfg.apiKey, 'anthropic-version': '2023-06-01' },
      {
        model: this.cfg.model,
        max_tokens: req.maxTokens,
        ...(req.system ? { system: req.system } : {}),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        messages: req.messages,
      },
      this.cfg.timeoutMs ?? 60_000,
      req.signal,
    );
    const parsed = Answer.safeParse(raw);
    if (!parsed.success)
      throw new AiError('bad_response', 'The AI service sent an answer FlowTest did not expect.');
    if (parsed.data.stop_reason === 'refusal')
      throw new AiError('refused', 'The AI service declined to answer this request.');
    const text = parsed.data.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('');
    return {
      text,
      model: parsed.data.model ?? this.cfg.model,
      usage: {
        inputTokens: parsed.data.usage?.input_tokens ?? 0,
        outputTokens: parsed.data.usage?.output_tokens ?? 0,
      },
    };
  }
}
