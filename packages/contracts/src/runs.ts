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
  /** Set when the run belongs to a suite run. */
  suiteRunId: z.string().nullable(),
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

export const RunLogEntrySchema = z.object({
  /** Milliseconds since the pass started. */
  at: z.number(),
  kind: z.enum(['console', 'warning', 'error', 'network']),
  text: z.string(),
});

export const RunResultSchema = z.object({
  id: z.string(),
  rowIndex: z.number().int(),
  rowLabel: z.string().nullable(),
  status: RunStatusSchema,
  durationMs: z.number().int(),
  error: z.string().nullable(),
  logs: z.array(RunLogEntrySchema),
  /** Download with GET /artifacts/{id}/content; open it at trace.playwright.dev. */
  traceId: z.string().nullable(),
  steps: z.array(StepResultSchema),
});

export const RunDetailSchema = RunSchema.extend({
  results: z.array(RunResultSchema),
});

export const RunListSchema = z.object({ items: z.array(RunSchema) });

export const RunHistoryQuerySchema = z.object({
  status: RunStatusSchema.optional(),
  testId: z.string().optional(),
  environmentId: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const RunHistorySchema = z.object({
  items: z.array(RunSchema),
  nextCursor: z.string().nullable(),
});

export const SuiteRunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  suiteId: z.string().nullable(),
  name: z.string(),
  /** Worst result so far: still going while any run is waiting or running. */
  status: RunStatusSchema,
  createdAt: z.string(),
  counts: z.object({
    total: z.number().int(),
    passed: z.number().int(),
    failed: z.number().int(),
    active: z.number().int(),
    other: z.number().int(),
  }),
  runs: z.array(RunSchema),
});

/** Worst status wins; anything still going keeps the whole suite run going. */
export function suiteRunStatus(statuses: RunStatus[]): RunStatus {
  if (statuses.length === 0) return 'PASSED';
  if (statuses.some((s) => s === 'RUNNING')) return 'RUNNING';
  if (statuses.some((s) => s === 'QUEUED')) return 'QUEUED';
  for (const s of ['ERROR', 'FAILED', 'TIMED_OUT', 'CANCELLED'] as const)
    if (statuses.includes(s)) return s;
  return 'PASSED';
}

export type RunLog = z.output<typeof RunLogEntrySchema>;
