import {
  LOCATOR_KINDS,
  MAX_HEADER_RULES,
  StepSchema,
  TestHeaderSchema,
} from '@flowtest/test-format';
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

/** What a run exercises: pages in a browser (UI), HTTP requests (API), or both. */
export const RUN_KINDS = ['UI', 'API', 'UI_API'] as const;
export const RunKindSchema = z.enum(RUN_KINDS);
export type RunKind = z.output<typeof RunKindSchema>;

/** Edge is Microsoft's build of Chromium; WebKit is the engine inside Safari. */
export const BROWSER_NAMES = ['chromium', 'firefox', 'webkit', 'edge'] as const;
export type BrowserName = (typeof BROWSER_NAMES)[number];

/** The browsers of this install. One that is not available needs the bigger worker image. */
export const RunBrowsersSchema = z.object({
  items: z.array(z.object({ name: z.enum(BROWSER_NAMES), available: z.boolean() })),
});

/**
 * Phones a run can act as: screen, touch and the way the phone introduces itself to the site. `name` is the
 * Playwright device; `browser` is the engine the real phone uses. To add one, add it here and to VIEWPORTS,
 * VIEWPORT_SIZES and the names in the web app.
 */
export const PHONES = {
  'iphone-17': { name: 'iPhone 17', browser: 'webkit' },
  'pixel-10': { name: 'Pixel 10', browser: 'chromium' },
} as const satisfies Record<string, { name: string; browser: BrowserName }>;
export const phoneOf = (viewport: string) =>
  (PHONES as Record<string, { name: string; browser: BrowserName } | undefined>)[viewport];

/** What a run acts as. The first four only set the size of the window. */
export const VIEWPORTS = [
  'desktop',
  'laptop',
  'tablet',
  'mobile',
  'iphone-17',
  'pixel-10',
] as const;
export type Viewport = (typeof VIEWPORTS)[number];
export const VIEWPORT_SIZES: Record<(typeof VIEWPORTS)[number], { width: number; height: number }> =
  {
    desktop: { width: 1280, height: 720 },
    laptop: { width: 1440, height: 900 },
    tablet: { width: 768, height: 1024 },
    mobile: { width: 390, height: 844 },
    'iphone-17': { width: 402, height: 681 },
    'pixel-10': { width: 360, height: 732 },
  };

export const StartRunSchema = z.object({
  /** Defaults to the project's default environment. */
  environmentId: z.string().nullable().optional(),
  browser: z.enum(BROWSER_NAMES).optional(),
  /** The device: a window size, or a phone (iphone-17, pixel-10). Defaults to the project's setting. */
  viewport: z.enum(VIEWPORTS).optional(),
  /** Extra attempts after a failed one, 0 to 3. Defaults to the install's setting. */
  retries: z.number().int().min(0).max(3).optional(),
  /** How long one step may wait, in seconds (1 to 120). Defaults to the install's setting. */
  stepTimeoutSeconds: z.number().int().min(1).max(120).optional(),
  /** Whole-run time limit in minutes (1 to 60). Defaults to the install's setting. */
  timeoutMinutes: z.number().int().min(1).max(60).optional(),
  /** Sending the same key again returns the first run instead of starting another. */
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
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
  /** UI (browser steps), API (HTTP requests) or UI_API (both). */
  kind: RunKindSchema,
  browser: z.string(),
  viewport: z.string(),
  retries: z.number().int(),
  /** Attempts started so far. */
  attempts: z.number().int(),
  /** Plain-language reason for ERROR and TIMED_OUT. */
  error: z.string().nullable(),
  startedByName: z.string().nullable(),
  /** Set when the run belongs to a suite run. */
  suiteRunId: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const HealLocatorSchema = z.object({
  kind: z.enum(LOCATOR_KINDS),
  value: z.string(),
  name: z.string().optional(),
  exact: z.boolean().optional(),
});
export const HealSchema = z.object({
  stepId: z.string(),
  /** Set when the step is inside a step group. */
  stepGroupId: z.string().optional(),
  from: HealLocatorSchema,
  to: HealLocatorSchema,
  /** True when the run carried on with the new locator; false when it only suggested it. */
  applied: z.boolean(),
});

const ApiHeaders = z.record(z.string(), z.string());
/** What an API step sent and got back. Secrets are masked and long bodies are cut. */
export const ApiRecordSchema = z.object({
  request: z.object({
    method: z.string(),
    url: z.string(),
    headers: ApiHeaders,
    body: z.string().optional(),
  }),
  response: z
    .object({
      status: z.number().int(),
      statusText: z.string(),
      headers: ApiHeaders,
      body: z.string(),
      truncated: z.boolean(),
      /** Size of the answer in bytes; older runs do not have it. */
      sizeBytes: z.number().int().optional(),
      /** True when the project keeps no response bodies. */
      bodyOmitted: z.boolean().optional(),
    })
    .optional(),
  durationMs: z.number(),
  /** Values the step saved for later steps (secret ones show as ***). */
  saved: z.array(z.object({ variable: z.string(), value: z.string() })).optional(),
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
  /** Milliseconds from the start of the pass; lines up with the browser log. */
  atMs: z.number().int().nullable(),
  pageUrl: z.string().nullable(),
  /** The step as written, with {{names}}, when `description` shows their real values; otherwise null. */
  rawDescription: z.string().nullable().optional(),
  locator: z.string().nullable(),
  /** Locators that did not match, and the ones used or suggested instead (self-healing). */
  heals: z.array(HealSchema),
  /** For API steps: the request and response. */
  api: ApiRecordSchema.nullable(),
  /** The page element the step used, and the version of its locators at run time. */
  elementId: z.string().nullable().optional(),
  elementVersion: z.number().int().nullable().optional(),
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
  /** 1 for the first try; higher numbers are retries. */
  attempt: z.number().int(),
  rowLabel: z.string().nullable(),
  status: RunStatusSchema,
  durationMs: z.number().int(),
  error: z.string().nullable(),
  logs: z.array(RunLogEntrySchema),
  /** Download with GET /artifacts/{id}/content; open it at trace.playwright.dev. */
  traceId: z.string().nullable(),
  /** Play with GET /artifacts/{id}/content (video/webm, supports seeking). */
  videoId: z.string().nullable(),
  /** The pass step by step, with pictures: GET /artifacts/{id}/content (JSON, see ReplaySchema). */
  replayId: z.string().nullable(),
  steps: z.array(StepResultSchema),
});

/** A stored replay. The worker writes it (packages/playwright-adapter, replay.ts); the replay page reads it. */
export const ReplaySchema = z.object({
  version: z.literal(1),
  width: z.number(),
  height: z.number(),
  frames: z.array(
    z.object({
      position: z.number().int(),
      /** Above 0 for a step inside a step group. */
      depth: z.number().int(),
      description: z.string(),
      status: z.enum(['PASSED', 'FAILED']),
      startMs: z.number(),
      endMs: z.number(),
      pageUrl: z.string().optional(),
      /** Indexes into pictures. */
      before: z.number().int().optional(),
      after: z.number().int().optional(),
      box: z
        .object({
          on: z.enum(['before', 'after']),
          x: z.number(),
          y: z.number(),
          width: z.number(),
          height: z.number(),
        })
        .optional(),
      error: z.string().optional(),
    }),
  ),
  /** JPEG pictures in base64; null when one was dropped to save space. */
  pictures: z.array(
    z
      .string()
      .regex(/^[A-Za-z0-9+/=]*$/)
      .nullable(),
  ),
  requests: z.array(
    z.object({
      at: z.number(),
      method: z.string(),
      url: z.string(),
      type: z.string(),
      status: z.number().optional(),
      durationMs: z.number().optional(),
      failed: z.string().optional(),
    }),
  ),
});
export type Replay = z.output<typeof ReplaySchema>;

/** A random value made during a run. A secret value (a password) comes back as null. */
export const GeneratedValueSchema = z.object({
  /** The name later steps used ({{name}}), or the token such as random.email. */
  name: z.string(),
  kind: z.string(),
  value: z.string().nullable(),
  secret: z.boolean(),
  /** A "Generate a value" step, a data table cell, or a {{random.x}} token. */
  source: z.enum(['step', 'table', 'token']),
});

export const RunDetailSchema = RunSchema.extend({
  results: z.array(RunResultSchema),
  generatedValues: z.array(GeneratedValueSchema),
});

export const RunListSchema = z.object({ items: z.array(RunSchema) });

export const DeleteRunsSchema = z.object({
  runIds: z.array(z.string()).min(1, 'Choose at least one execution.').max(100),
});
export const DeleteRunsResultSchema = z.object({ deleted: z.number().int() });

export const RunHistoryQuerySchema = z.object({
  status: RunStatusSchema.optional(),
  /** UI and API also return runs that did both (UI_API); UI_API returns only those. */
  kind: RunKindSchema.optional(),
  testId: z.string().optional(),
  environmentId: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const RunHistorySchema = z.object({
  items: z.array(RunSchema),
  nextCursor: z.string().nullable(),
});

/** Run every test that carries at least one of the chosen tags. */
export const StartTagRunSchema = StartRunSchema.extend({
  tagIds: z.array(z.string()).min(1, 'Choose at least one tag to run.').max(20),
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

/** One line in the list of suite runs: no test runs, just the totals. */
export const SuiteRunSummarySchema = SuiteRunSchema.omit({ runs: true });
export const SuiteRunListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const SuiteRunListSchema = z.object({ items: z.array(SuiteRunSummarySchema) });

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
export type Heal = z.output<typeof HealSchema>;
export type ApiRecord = z.output<typeof ApiRecordSchema>;
export type SendApiResult = z.output<typeof SendApiResultSchema>;

export const RunStatsSchema = z.object({
  queued: z.number().int(),
  running: z.number().int(),
  /** Seconds the oldest waiting run has waited, or null when nothing waits. */
  oldestQueuedSeconds: z.number().int().nullable(),
  last24h: z.object({
    total: z.number().int(),
    passed: z.number().int(),
    failed: z.number().int(),
    error: z.number().int(),
    /** Average duration of finished runs, in seconds. */
    averageSeconds: z.number().nullable(),
  }),
});

// ---- schedules ----
export const ScheduleSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  testId: z.string().nullable(),
  suiteId: z.string().nullable(),
  tagId: z.string().nullable(),
  /** Name of the test, suite or tag, for display. */
  targetName: z.string(),
  environmentId: z.string().nullable(),
  browser: z.string(),
  viewport: z.string(),
  cron: z.string(),
  timezone: z.string(),
  enabled: z.boolean(),
  lastRunAt: z.string().nullable(),
  /** The next few times it will run (ISO), empty when disabled. */
  nextRuns: z.array(z.string()),
});
export const ScheduleListSchema = z.object({ items: z.array(ScheduleSchema) });
const CronField = z
  .string()
  .trim()
  .min(1, 'Enter when to run, for example "0 7 * * 1-5" for weekdays at 7:00.')
  .max(100);
export const CreateScheduleSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name for this schedule.').max(120),
    testId: z.string().optional(),
    suiteId: z.string().optional(),
    /** Run every test that has this tag. */
    tagId: z.string().optional(),
    environmentId: z.string().nullable().optional(),
    browser: z.enum(BROWSER_NAMES).optional(),
    viewport: z.enum(VIEWPORTS).optional(),
    cron: CronField,
    timezone: z.string().trim().min(1).max(60).default('UTC'),
    enabled: z.boolean().default(true),
  })
  .refine((v) => [v.testId, v.suiteId, v.tagId].filter(Boolean).length === 1, {
    message: 'Choose one test, one suite or one tag to run.',
  });
export const UpdateScheduleSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  environmentId: z.string().nullable().optional(),
  browser: z.enum(BROWSER_NAMES).optional(),
  viewport: z.enum(VIEWPORTS).optional(),
  cron: CronField.optional(),
  timezone: z.string().trim().min(1).max(60).optional(),
  enabled: z.boolean().optional(),
});

// ---- healed locators ----
export const HealedLocatorSchema = z.object({
  /** Stable key for the list: where the step lives plus the locator pair. */
  key: z.string(),
  testId: z.string().nullable(),
  testName: z.string().nullable(),
  stepGroupId: z.string().nullable(),
  stepGroupName: z.string().nullable(),
  stepId: z.string(),
  stepDescription: z.string(),
  from: HealLocatorSchema,
  to: HealLocatorSchema,
  /** How many step runs needed this in the last 30 days. */
  count: z.number().int(),
  lastRunId: z.string(),
  lastAt: z.string(),
});
export const HealedLocatorListSchema = z.object({ items: z.array(HealedLocatorSchema) });
export const ApplyHealedLocatorSchema = z
  .object({
    testId: z.string().optional(),
    stepGroupId: z.string().optional(),
    stepId: z.string().min(1),
    locator: HealLocatorSchema,
  })
  .refine((v) => Boolean(v.testId) !== Boolean(v.stepGroupId), {
    message: 'Choose either a test or a step group.',
  });
export const ApplyHealedLocatorResultSchema = z.object({ version: z.number().int() });

/** Try one API request step without saving or running a test. */
export const SendApiRequestSchema = z.object({
  /** An "apiRequest" step, as it is in the editor. */
  step: StepSchema.refine((s) => s.type === 'apiRequest', {
    message: 'Send an API request step.',
  }),
  /** Defaults to the project's default environment. */
  environmentId: z.string().optional(),
  /** Values for {{variables}} saved by earlier steps, for example an id from a previous request. */
  variables: z.record(z.string(), z.string()).optional(),
  /** The test's own request headers, on top of the environment's. */
  headers: z.array(TestHeaderSchema).max(MAX_HEADER_RULES).optional(),
});
export const SendApiResultSchema = z.object({
  /** What was sent and received; present unless the request could not be built. */
  record: ApiRecordSchema.nullable(),
  /** A plain-language reason when it failed, otherwise null. */
  error: z.string().nullable(),
  /** Values the step would save for later steps. */
  saved: z.record(z.string(), z.string()),
});
