import { z } from 'zod';

/** All files of one import together, in characters. The API accepts a slightly larger request. */
export const MAX_PLAYWRIGHT_IMPORT = 3_000_000;

const Files = z
  .array(
    z.object({
      /** The path or name, for example tests/login.spec.ts. Imports between the files follow it. */
      path: z.string().trim().min(1).max(300),
      content: z.string().max(1_000_000, 'Each file must be under 1 MB.'),
    }),
  )
  .min(1, 'Choose at least one Playwright file.')
  .max(200, 'Import at most 200 files at a time.')
  .refine((f) => f.reduce((n, x) => n + x.content.length, 0) <= MAX_PLAYWRIGHT_IMPORT, {
    message: 'These files are over 3 MB together. Import fewer at a time.',
  });

export const PreviewPlaywrightSchema = z.object({ files: Files });
export const ImportPlaywrightSchema = z.object({
  files: Files,
  /** The keys of the tests to import, from the preview. Left out: every test that is not skipped. */
  keys: z.array(z.string().max(600)).min(1, 'Choose at least one test.').max(200).optional(),
  /** Put every test in this suite. Left out: one suite for each file, named after it. */
  suiteId: z.string().max(64).optional(),
});

export const PlaywrightIssueSchema = z.object({
  /** missing: no step was made. changed: there is a step, but it is not exactly the same. */
  level: z.enum(['missing', 'changed']),
  file: z.string(),
  line: z.number().int(),
  code: z.string(),
  reason: z.string(),
});
const Problem = z.object({ file: z.string(), message: z.string() });

export const PlaywrightPreviewSchema = z.object({
  tests: z.array(
    z.object({
      key: z.string(),
      file: z.string(),
      line: z.number().int(),
      name: z.string(),
      tags: z.array(z.string()),
      /** Marked test.skip or test.fixme in the file. */
      skipped: z.boolean(),
      /** The project already has a test with this name; importing makes a second one. */
      exists: z.boolean(),
      hasChecks: z.boolean(),
      steps: z.array(z.object({ text: z.string(), missing: z.boolean() })),
      issues: z.array(PlaywrightIssueSchema),
    }),
  ),
  /** Files that could not be read, and tests that were left out. */
  problems: z.array(Problem),
  /** Remarks about code outside the tests. */
  notes: z.array(PlaywrightIssueSchema),
  /** Values such as {{APP_USER}} that must be set before the tests can run. */
  variables: z.array(z.string()),
  /** The base address in the Playwright config, when it was among the files. */
  baseUrl: z.string().nullable(),
});
export const PlaywrightResultSchema = z.object({
  created: z.number().int(),
  suites: z.array(z.object({ id: z.string(), name: z.string() })),
  tests: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** Lines without a step (each is marked by a note in the test), and lines that came over differently. */
      missing: z.number().int(),
      changed: z.number().int(),
    }),
  ),
  problems: z.array(Problem),
  variables: z.array(z.string()),
});
export type PreviewPlaywrightInput = z.output<typeof PreviewPlaywrightSchema>;
export type ImportPlaywrightInput = z.output<typeof ImportPlaywrightSchema>;
export type PlaywrightPreview = z.output<typeof PlaywrightPreviewSchema>;
export type PlaywrightResult = z.output<typeof PlaywrightResultSchema>;
