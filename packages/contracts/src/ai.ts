import { z } from './zod.js';

export const AI_PROVIDERS = ['anthropic', 'openai-compatible'] as const;

const Url = z
  .string()
  .trim()
  .max(300)
  .refine((v) => /^https?:\/\/[^\s]+$/i.test(v), {
    message: 'Enter a full address that starts with http:// or https://.',
  });

/** What an Owner or Admin sees. The API key is never returned, only whether one is stored. */
export const AiSettingsSchema = z.object({
  enabled: z.boolean(),
  provider: z.enum(AI_PROVIDERS),
  baseUrl: z.string().nullable(),
  model: z.string().nullable(),
  hasApiKey: z.boolean(),
  monthlyCallCap: z.number().int(),
  monthlyTokenCap: z.number().int(),
  keepHistory: z.boolean(),
  sendScreenshots: z.boolean(),
  /** True when the server's AI_DISABLED setting blocks AI for the whole install, whatever is chosen here. */
  blockedByServer: z.boolean(),
  /** What an install gets when it leaves a field empty. */
  defaults: z.object({ anthropicModel: z.string(), anthropicBaseUrl: z.string() }),
});

export const UpdateAiSettingsSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(AI_PROVIDERS),
    baseUrl: Url.nullable().optional(),
    model: z.string().trim().max(100).nullable().optional(),
    /** Leave out to keep the stored key, send null to remove it. */
    apiKey: z
      .string()
      .trim()
      .min(8, 'That key looks too short. Paste the whole key.')
      .max(500)
      .nullable()
      .optional(),
    monthlyCallCap: z.number().int().min(1).max(1_000_000),
    monthlyTokenCap: z.number().int().min(1000).max(1_000_000_000),
    keepHistory: z.boolean(),
    sendScreenshots: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.provider === 'openai-compatible') {
      if (!v.baseUrl)
        ctx.addIssue({
          code: 'custom',
          path: ['baseUrl'],
          message: 'Enter the service address, for example http://localhost:11434/v1 for Ollama.',
        });
      if (!v.model)
        ctx.addIssue({
          code: 'custom',
          path: ['model'],
          message: 'Enter the model name your service uses, for example llama3.1.',
        });
    }
  });

export const AiTestResultSchema = z.object({ ok: z.boolean(), message: z.string() });

export const AiUsageSchema = z.object({
  /** Calendar month in UTC, for example 2026-12. */
  month: z.string(),
  calls: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  callCap: z.number().int(),
  tokenCap: z.number().int(),
  recent: z.array(
    z.object({
      id: z.string(),
      at: z.string(),
      purpose: z.string(),
      projectName: z.string().nullable(),
      userName: z.string().nullable(),
      model: z.string(),
      status: z.enum(['OK', 'ERROR', 'BLOCKED']),
      tokens: z.number().int(),
      error: z.string().nullable(),
    }),
  ),
});
