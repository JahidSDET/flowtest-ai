import { z } from './zod.js';

export const RUN_STATUSES = [
  'QUEUED',
  'RUNNING',
  'PASSED',
  'FAILED',
  'ERROR',
  'CANCELLED',
  'TIMED_OUT',
] as const;
export const RunStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.output<typeof RunStatusSchema>;

/** A run that will not change any more. */
export const isFinishedRun = (s: RunStatus) => s !== 'QUEUED' && s !== 'RUNNING';

export const BROWSER_NAMES = ['chromium', 'firefox', 'webkit'] as const;

export const StartRunSchema = z.object({
  /** Defaults to the project's default environment. */
  environmentId: z.string().nullable().optional(),
  browser: z.enum(BROWSER_NAMES).optional(),
});

export const RunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  testId: z.string(),
  testName: z.string(),
  /** The saved version that ran (or will run). */
  testVersion: z.number().int(),
  environmentId: z.string().nullable(),
  environmentName: z.string().nullable(),
  status: RunStatusSchema,
  browser: z.string(),
  /** Plain-language reason for ERROR and TIMED_OUT. */
  error: z.string().nullable(),
  startedByName: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const StepResultSchema = z.object({
  position: z.number().int(),
  stepId: z.string().nullable(),
  description: z.string(),
  status: z.enum(['PASSED', 'FAILED', 'SKIPPED']),
  durationMs: z.number().int(),
  error: z.string().nullable(),
  /** Open it with GET /artifacts/{id}/content. */
  screenshotId: z.string().nullable(),
});

export const RunResultSchema = z.object({
  id: z.string(),
  rowIndex: z.number().int(),
  rowLabel: z.string().nullable(),
  status: RunStatusSchema,
  durationMs: z.number().int(),
  error: z.string().nullable(),
  steps: z.array(StepResultSchema),
});

export const RunDetailSchema = RunSchema.extend({
  results: z.array(RunResultSchema),
});

export const RunListSchema = z.object({ items: z.array(RunSchema) });
