import { z } from './zod.js';

// ---- Git: FlowTest pushes the project's Playwright script to a repository (one way, never read back) ----
export const GIT_PROVIDERS = ['github', 'generic'] as const;
export const GIT_MODES = ['direct', 'pullRequest'] as const;
export type GitMode = (typeof GIT_MODES)[number];
/** CI file written at the repository root with the framework: none, a GitHub Actions workflow or a GitLab pipeline. */
export const GIT_EXPORT_STYLES = ['flat', 'pageObjects'] as const;
export const GIT_CI_TARGETS = ['none', 'github', 'gitlab'] as const;

export const GitConnectionSchema = z.object({
  provider: z.enum(GIT_PROVIDERS),
  url: z.string(),
  branch: z.string(),
  folder: z.string(),
  /** What the push form starts with. The person can choose again on every push. */
  defaultMode: z.enum(GIT_MODES),
  ciTarget: z.enum(GIT_CI_TARGETS),
  exportStyle: z.enum(GIT_EXPORT_STYLES),
  authKind: z.enum(['token', 'deployKey']),
  username: z.string().nullable(),
  /** Add this to the repository's deploy keys with write access. Only for deployKey. */
  publicKey: z.string().nullable(),
  hasSecret: z.boolean(),
  createdAt: z.string(),
});
export const GitStateSchema = z.object({
  connection: GitConnectionSchema.nullable(),
  /** Tests changed since the last successful push (all tests when nothing was pushed yet). */
  changedTests: z.number().int(),
  totalTests: z.number().int(),
  lastPushAt: z.string().nullable(),
});

const Url = z
  .string()
  .trim()
  .min(1, 'Enter the repository address, for example https://github.com/your-company/tests.git.')
  .max(500);
export const ConnectGitSchema = z.object({
  provider: z.enum(GIT_PROVIDERS).default('generic'),
  url: Url,
  branch: z
    .string()
    .trim()
    .min(1, 'Enter a branch name, for example main.')
    .max(100)
    .default('main'),
  folder: z
    .string()
    .trim()
    .min(1, 'Enter a folder, for example playwright.')
    .max(100)
    .default('playwright'),
  defaultMode: z.enum(GIT_MODES).default('direct'),
  ciTarget: z.enum(GIT_CI_TARGETS).default('none'),
  exportStyle: z.enum(GIT_EXPORT_STYLES).default('flat'),
  auth: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('token'),
      /** GitHub accepts any name; GitLab accepts "oauth2"; Bitbucket repository tokens need "x-token-auth". */
      username: z.string().trim().min(1).max(100).default('x-access-token'),
      /** Leave out to keep the saved token when only changing the branch or folder. */
      token: z.string().min(1).max(4000).optional(),
    }),
    /** FlowTest makes the key pair; the response shows the public key to add to the repository. */
    z.object({ kind: z.literal('deployKey'), regenerate: z.boolean().default(false) }),
  ]),
});
export const GitTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  branches: z.array(z.string()),
});

export const GitPushRequestSchema = z.object({
  mode: z.enum(GIT_MODES),
  message: z.string().trim().min(1, 'Write a short commit message.').max(200),
  /** Pull request mode: the new branch; default flowtest/<project>-<date>. */
  newBranch: z.string().trim().max(100).optional(),
  /** Which environment's address goes into the script. Defaults to the project's default environment. */
  environmentId: z.string().optional(),
  /** Replace files that were edited by hand in Git since the last push. */
  replaceHandEdits: z.boolean().default(false),
  /**
   * What to do with files edited by hand in Git: ask (stop), replace them, or merge (keep both the engineer's
   * edits and FlowTest's changes, and never remove files FlowTest did not write). Overrides replaceHandEdits.
   */
  handEdits: z.enum(['ask', 'replace', 'merge']).optional(),
  /** Merge only: a file changed in the same place on both sides: keep the engineer's version or use FlowTest's. */
  conflictChoice: z.enum(['keepMine', 'useFlowTest']).optional(),
});
export const GitPreviewSchema = z.object({
  files: z.array(
    z.object({
      path: z.string(),
      status: z.enum(['new', 'changed', 'unchanged', 'removed']),
      /** A unified diff against what is in Git now (empty for unchanged files, cut at 6000 characters). */
      diff: z.string(),
    }),
  ),
  /** Files in Git changed by hand since the last push. */
  handEdited: z.array(z.string()),
  /** Of those, the ones changed by hand and by FlowTest in the same place: the push needs a choice. */
  conflicts: z.array(z.string()),
  /** Files FlowTest did not write that sit where it wants to write (a CI file): left alone. */
  skippedFiles: z.array(z.string()),
  warnings: z.array(z.string()),
});
export const GitPushResultSchema = z.object({
  status: z.enum(['ok', 'nochange']),
  mode: z.enum(GIT_MODES),
  branch: z.string(),
  commit: z.string(),
  tests: z.number().int(),
  files: z.number().int(),
  /** Pull request mode on GitHub with a token: the pull request. */
  pullRequestUrl: z.string().nullable(),
  /** Pull request mode elsewhere: open this to compare and create it. */
  compareUrl: z.string().nullable(),
  warnings: z.array(z.string()),
  message: z.string(),
  /** Files edited by hand that were merged with FlowTest's changes. */
  merged: z.array(z.string()),
  /** Files left as the engineer has them. */
  kept: z.array(z.string()),
});
export const GitHistorySchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      createdAt: z.string(),
      userName: z.string().nullable(),
      mode: z.enum(GIT_MODES),
      branch: z.string(),
      commit: z.string().nullable(),
      tests: z.number().int(),
      status: z.enum(['ok', 'nochange', 'failed']),
      message: z.string().nullable(),
      pullRequestUrl: z.string().nullable(),
    }),
  ),
});
