import { z } from 'zod';
import { AiError } from './errors.js';
import { joinUrl, postJson } from './http.js';
import type { AiProvider, AiRequest, ProviderConfig } from './types.js';

const Answer = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullish() }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

/** Works with OpenAI and with local servers that copy its API (Ollama, vLLM, LM Studio, llama.cpp). */
export class OpenAiCompatibleProvider implements AiProvider {
  readonly id = 'openai-compatible';
  constructor(private readonly cfg: ProviderConfig) {}

  async complete(req: AiRequest) {
    if (!this.cfg.baseUrl)
      throw new AiError(
        'not_configured',
        'Enter the service address in Settings, then AI, for example http://localhost:11434/v1 for Ollama.',
      );
    if (!this.cfg.model)
      throw new AiError('not_configured', 'Enter the model name in Settings, then AI.');
    const raw = await postJson(
      joinUrl(this.cfg.baseUrl, '/chat/completions'),
      this.cfg.apiKey ? { authorization: `Bearer ${this.cfg.apiKey}` } : {},
      {
        model: this.cfg.model,
        max_tokens: req.maxTokens,
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        messages: [
          ...(req.system ? [{ role: 'system', content: req.system }] : []),
          ...req.messages,
        ],
      },
      this.cfg.timeoutMs ?? 120_000,
      req.signal,
    );
    const parsed = Answer.safeParse(raw);
    if (!parsed.success)
      throw new AiError('bad_response', 'The AI service sent an answer FlowTest did not expect.');
    const choice = parsed.data.choices[0]!;
    if (choice.finish_reason === 'content_filter')
      throw new AiError('refused', 'The AI service declined to answer this request.');
    return {
      text: choice.message.content ?? '',
      model: parsed.data.model ?? this.cfg.model,
      usage: {
        inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
        outputTokens: parsed.data.usage?.completion_tokens ?? 0,
      },
    };
  }
}
