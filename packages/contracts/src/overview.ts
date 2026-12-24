import { z } from './zod.js';
import { RunKindSchema, RunStatusSchema } from './runs.js';
import { PROJECT_HEALTH } from './library.js';

/** Dashboard: project cards with counts, plus the latest saved changes. */
export const DashboardSchema = z.object({
  totals: z.object({
    projects: z.number(),
    tests: z.number(),
    runsLast7Days: z.number(),
    passedLast7Days: z.number(),
    /** Runs that ended FAILED, ERROR or TIMED_OUT in the last 7 days. */
    failedLast7Days: z.number(),
    /** Tests whose status is Ready (not Draft or Deprecated). */
    readyTests: z.number(),
  }),
  /** Runs per day for the last 7 days, oldest first. Days are UTC. */
  runsByDay: z.array(
    z.object({ date: z.string(), passed: z.number(), failed: z.number(), other: z.number() }),
  ),
  /** Finished runs of the last 7 days by type, for the pass rate of UI and API tests. */
  byKind: z.array(z.object({ kind: RunKindSchema, finished: z.number(), passed: z.number() })),
  recentRuns: z.array(
    z.object({
      id: z.string(),
      projectId: z.string(),
      projectName: z.string(),
      testName: z.string(),
      environmentName: z.string().nullable(),
      browser: z.string(),
      kind: RunKindSchema,
      status: RunStatusSchema,
      createdAt: z.string(),
      durationMs: z.number().nullable(),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** UI or API project. The web app hides API projects while API testing is switched off. */
      kind: z.enum(['UI', 'API']),
      description: z.string().nullable(),
      testCount: z.number(),
      /** Tests whose status is Ready. */
      readyCount: z.number(),
      suiteCount: z.number(),
      lastRunStatus: RunStatusSchema.nullable(),
      health: z.enum(PROJECT_HEALTH),
      passRate: z.number().int().nullable(),
      lastActivityAt: z.string(),
    }),
  ),
  /** Tests whose newest finished run failed, worst and newest first, with what to look at. */
  needsAttention: z.array(
    z.object({
      testId: z.string(),
      testName: z.string(),
      projectId: z.string(),
      projectName: z.string(),
      runId: z.string(),
      finishedAt: z.string(),
      /** "Step 8: Click Sign in", or null when the run failed before any step. */
      failedStep: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
  recentChanges: z.array(
    z.object({
      testId: z.string(),
      testName: z.string(),
      projectId: z.string(),
      projectName: z.string(),
      version: z.number(),
      authorName: z.string().nullable(),
      at: z.string(),
    }),
  ),
});
export type Dashboard = z.infer<typeof DashboardSchema>;

export const SearchQuerySchema = z.object({
  q: z.string().trim().min(1, 'Type at least one character to search.').max(100),
});
export const SearchResultSchema = z.object({
  items: z.array(
    z.object({
      kind: z.enum(['project', 'test', 'step_group']),
      id: z.string(),
      title: z.string(),
      /** The project (for a test or step group) or a short description. */
      subtitle: z.string().nullable(),
      projectId: z.string(),
    }),
  ),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

const Light = z.enum(['ok', 'warning', 'problem', 'unknown']);
/** What the system health page shows. Never contains secrets. */
export const SystemHealthSchema = z.object({
  version: z.string(),
  instanceName: z.string(),
  uptimeSeconds: z.number(),
  database: z.object({
    status: Light,
    appliedMigrations: z.number(),
    /** null when this install cannot tell (the migration files are not in the image). */
    pendingMigrations: z.number().nullable(),
  }),
  storage: z.object({
    status: Light,
    driver: z.string(),
    writable: z.boolean(),
    diskFreeBytes: z.number().nullable(),
    diskTotalBytes: z.number().nullable(),
  }),
  worker: z.object({ status: Light }),
  encryption: z.object({
    status: Light,
    keyVersion: z.number(),
    /** Secret values still encrypted with an older key. Run rotate-key to move them. */
    valuesOnOlderKey: z.number(),
  }),
  email: z.object({ configured: z.boolean() }),
  license: z.object({ status: z.enum(['not_set', 'set']) }),
  /** The last backup.sh run that finished. unknown: none yet; warning: older than 36 hours. */
  backup: z.object({
    status: Light,
    lastBackupAt: z.string().nullable(),
    sizeBytes: z.number().nullable(),
  }),
});
export type SystemHealth = z.infer<typeof SystemHealthSchema>;

/**
 * An export of an organization's test content, for moving between installs.
 * Secret values are never included; secret variables are exported by name only.
 */
export const BundleSchema = z.object({
  format: z.literal('flowtest-bundle'),
  formatVersion: z.literal(1),
  exportedAt: z.string(),
  appVersion: z.string(),
  projects: z.array(
    z.object({
      name: z.string().min(1).max(120),
      description: z.string().nullable(),
      defaultBrowser: z.string(),
      defaultViewport: z.string(),
      captureScreenshots: z.boolean(),
      environments: z.array(
        z.object({
          name: z.string(),
          baseUrl: z.string(),
          /** The login name; the password is never exported (enter it again after importing). */
          username: z.string().nullable().optional(),
          hasPassword: z.boolean().optional(),
          isDefault: z.boolean(),
        }),
      ),
      variables: z.array(
        z.object({
          key: z.string(),
          environment: z.string().nullable(),
          isSecret: z.boolean(),
          /** null for secrets: enter the value again after importing. */
          value: z.string().nullable(),
        }),
      ),
      suites: z.array(
        z.object({
          ref: z.string(),
          parentRef: z.string().nullable(),
          name: z.string(),
          position: z.number(),
        }),
      ),
      stepGroups: z.array(
        z.object({
          ref: z.string(),
          name: z.string(),
          description: z.string().nullable(),
          definition: z.unknown(),
        }),
      ),
      dataTables: z.array(
        z.object({ ref: z.string(), name: z.string(), columns: z.unknown(), rows: z.unknown() }),
      ),
      tests: z.array(
        z.object({
          name: z.string(),
          description: z.string().nullable(),
          status: z.enum(['DRAFT', 'READY', 'DEPRECATED']),
          suiteRef: z.string().nullable(),
          position: z.number(),
          tags: z.array(z.string()),
          definition: z.unknown(),
        }),
      ),
    }),
  ),
});
export type Bundle = z.infer<typeof BundleSchema>;

export const ImportResultSchema = z.object({
  projects: z.number(),
  tests: z.number(),
  /** Projects that already had that name were imported with " (imported)" added. */
  renamed: z.array(z.string()),
  secretsToEnter: z.number(),
});

/** How many tests the worker runs at the same time. null means "use the server default". */
export const RunSettingsSchema = z.object({
  parallelRuns: z.number().int().min(1).max(16).nullable(),
  /** The number used when parallelRuns is not set (WORKER_CONCURRENCY on the server). */
  defaultParallelRuns: z.number().int(),
});
export const UpdateRunSettingsSchema = z.object({
  parallelRuns: z.number().int().min(1).max(16).nullable(),
});
export type RunSettings = z.infer<typeof RunSettingsSchema>;

export const DismissAttentionSchema = z.object({
  /** Hide one test's failure. Leave out to hide every failure now on the list. */
  testId: z.string().optional(),
});
export type DismissAttentionInput = z.infer<typeof DismissAttentionSchema>;
export const DismissAttentionResultSchema = z.object({ dismissed: z.number().int() });
