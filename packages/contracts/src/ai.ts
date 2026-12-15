import { StepSchema } from '@flowtest/test-format';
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

// ---- AI features ----
export const AiStatusSchema = z.object({
  available: z.boolean(),
  /** Plain-language reason when it is not available, with who can fix it. */
  reason: z.string().nullable(),
});

export const GenerateTestSchema = z.object({
  goal: z
    .string()
    .trim()
    .min(10, 'Describe what the test should do in at least a sentence.')
    .max(2000, 'Keep the description under 2000 characters.'),
  /** A full address, or a path such as /login that is added to the environment address. */
  startUrl: z.string().trim().max(500).optional(),
  environmentId: z.string().optional(),
  /** Open the start page first so the AI sees the real buttons and fields. Needs a start address. */
  lookAtPage: z.boolean().default(false),
});
export const GeneratedTestSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** Already checked against the test format. Nothing is saved until a person saves it. */
  steps: z.array(StepSchema),
  /** Things the AI wants checked, and steps that were dropped because they were not valid. */
  notes: z.array(z.string()),
  lookedAtPage: z.boolean(),
});

export const RewriteStepSchema = z.object({
  stepId: z.string().min(1),
  instruction: z
    .string()
    .trim()
    .min(3, 'Say what should change, for example "wait for the spinner to go away".')
    .max(500),
});
export const RewrittenStepSchema = z.object({
  before: StepSchema,
  after: z.array(StepSchema).min(1),
  notes: z.array(z.string()),
});

/** Note on version 1 of a test the AI wrote. The editor shows a "please review" banner while it is the only version. */
export const AI_DRAFT_NOTE = 'AI generated draft. Review before relying on it.';

// ---- failure analysis and assistant ----
export const ExplainFailureSchema = z.object({
  /** Which pass of the run (a data table row, or a retry). Default: the last failed pass. */
  resultId: z.string().optional(),
  /** Which step. Default: the first failed step of that pass. */
  position: z.number().int().min(0).optional(),
});
export const FailureExplanationSchema = z.object({
  summary: z.string(),
  cause: z.string(),
  suggestions: z.array(z.string()),
  /** A change to the test that would likely fix it. Review it, then apply it as a new version. */
  fix: z
    .object({
      testId: z.string(),
      stepId: z.string(),
      explanation: z.string(),
      before: StepSchema,
      after: z.array(StepSchema).min(1),
    })
    .nullable(),
});

export const FailureGroupsSchema = z.object({
  failed: z.number().int(),
  groups: z.array(
    z.object({
      title: z.string(),
      cause: z.string(),
      suggestion: z.string(),
      runIds: z.array(z.string()),
    }),
  ),
});

export const AskAssistantSchema = z.object({
  question: z.string().trim().min(3, 'Type a question.').max(800),
  testId: z.string().optional(),
  runId: z.string().optional(),
});
export const AssistantAnswerSchema = z.object({ answer: z.string() });
