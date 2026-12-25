import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1, 'Set DATABASE_URL so the worker can reach the database.'),
  STORAGE_PATH: z.string().optional(),
  ENCRYPTION_KEY: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined)),
  ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  /** Only while rotating the key: the old one, so values written with it stay readable. */
  ENCRYPTION_KEY_PREVIOUS: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined)),
  ENCRYPTION_KEY_PREVIOUS_VERSION: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).optional(),
  ),
  /** How many runs one worker process runs at the same time. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  /** How long one step waits for its element, in milliseconds. */
  STEP_TIMEOUT_MS: z.coerce.number().int().min(1000).default(15_000),
  /** Public address of this install, used in links inside messages. */
  APP_URL: z.string().default('http://localhost:8080'),
  /** Optional mail server for email notifications, e.g. smtp://user:pass@host:587 */
  SMTP_URL: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  /** Delete run screenshots and traces older than this many days. 0 keeps them forever. */
  /** How long a saved login is reused before the next test that starts signed in signs in again. */
  SAVED_LOGIN_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  RETENTION_DAYS: z.coerce.number().int().min(0).default(30),
  /** Screen videos of runs: on keeps failed passes (and passing ones when the project asks); off records nothing. */
  VIDEO_MODE: z.enum(['on', 'off']).default('on'),
  /** Keep a Playwright trace for: no pass, only failed passes, or every pass. */
  TRACE_MODE: z.enum(['off', 'failed', 'always']).default('failed'),
  /** Use an installed browser instead of the one Playwright downloaded (Chromium only). */
  FLOWTEST_BROWSER_PATH: z.string().optional(),
  /** Where the API reaches this worker for the in-app recorder. Keep it on the private network. */
  LIVE_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  /** How many recorder browsers can be open at once on this worker. */
  LIVE_MAX_SESSIONS: z.coerce.number().int().min(1).max(10).default(2),
  /** A recorder browser with no clicks or typing for this long is closed (the steps stay saved). */
  LIVE_IDLE_MINUTES: z.coerce.number().int().min(1).default(10),
  /** The longest one recording session may last. */
  LIVE_MAX_MINUTES: z.coerce.number().int().min(1).default(60),
  /** Let people watch a test's browser while it runs (Chromium and Edge). Off hides the Watch live button. */
  WATCH_LIVE: z.enum(['on', 'off']).default('on'),
  /** How many people can watch runs on this worker at once. */
  WATCH_MAX_VIEWERS: z.coerce.number().int().min(1).max(20).default(4),
  /** Comma-separated sites the recorder may open (example.com also allows www.example.com). Empty allows any. */
  LIVE_ALLOWED_HOSTS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    ),
  /** Refuse test targets on localhost and private networks (cloud metadata is always refused). */
  BLOCK_PRIVATE_TARGETS: z
    .string()
    .optional()
    .transform((v) => /^(1|true|yes)$/i.test(v?.trim() ?? '')),
  /** Hosts that stay allowed when BLOCK_PRIVATE_TARGETS is on. */
  TARGET_ALLOW_HOSTS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    ),
  /** Set to false to watch the browser on a desktop (development only). */
  HEADLESS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});
export type WorkerEnv = z.infer<typeof EnvSchema>;
export const loadEnv = (source: NodeJS.ProcessEnv = process.env): WorkerEnv =>
  EnvSchema.parse(source);
