import { z } from 'zod';

const EnvSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().default(4000),
    LOG_LEVEL: z.string().default('info'),
    DATABASE_URL: z.string().optional(),
    APP_URL: z.string().default('http://localhost:8080'),
    /** Extra browser origins allowed to call the auth routes, comma separated. */
    TRUSTED_ORIGINS: z.string().default(''),
    BETTER_AUTH_SECRET: z.string().min(16).optional(),
    /** Where uploaded files (step screenshots) are kept. The Docker bundle mounts a volume at /data/storage. */
    STORAGE_PATH: z.string().optional(),
    /** Only "local" exists today. An S3-compatible (MinIO) driver can be added behind the same interface. */
    STORAGE_DRIVER: z
      .enum(['local'], {
        error: 'STORAGE_DRIVER must be local. Other drivers are not available yet.',
      })
      .default('local'),
    /** How long one run may take before the worker stops it, in milliseconds. */
    RUN_TIMEOUT_MS: z.coerce.number().int().min(10_000).default(300_000),
    /** Extra attempts after a failed run when the person starting it does not choose. 0 to 3. */
    DEFAULT_RETRIES: z.coerce.number().int().min(0).max(3).default(0),
    /** Only shown in Settings as the default for "Parallel runs"; the worker is what uses it. */
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    /** Where the worker listens for the in-app recorder (private network only). */
    WORKER_URL: z.string().default('http://localhost:4100'),
    /** Optional mail server for email notifications, e.g. smtp://user:pass@host:587 */
    SMTP_URL: z.string().optional(),
    SMTP_FROM: z.string().optional(),
    /** Which key generation ENCRYPTION_KEY is. Raised by 1 each time the key is rotated. */
    ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
    /** Only while rotating: the old key, so existing values stay readable until rotate-key has run. */
    ENCRYPTION_KEY_PREVIOUS: z
      .string()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : undefined)),
    ENCRYPTION_KEY_PREVIOUS_VERSION: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.coerce.number().int().min(1).optional(),
    ),
    /** Shared or hosted installs: refuse test targets on localhost and private networks. Cloud metadata is always refused. */
    BLOCK_PRIVATE_TARGETS: z
      .string()
      .optional()
      .transform((v) => /^(1|true|yes)$/i.test(v?.trim() ?? '')),
    /** Comma-separated hosts that stay allowed when BLOCK_PRIVATE_TARGETS is on (example.com also allows www.example.com). */
    TARGET_ALLOW_HOSTS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** Comma-separated Git hosts people may connect (for example git.company.com). Empty means any host the target rules allow. */
    GIT_ALLOW_HOSTS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** Lets "import from a web address" reach private network addresses (localhost, 10.x, 192.168.x). Off by default. */
    OPENAPI_ALLOW_PRIVATE_URLS: z
      .string()
      .optional()
      .transform((v) => /^(1|true|yes)$/i.test(v?.trim() ?? '')),
    /** "open" (default) lets apps such as Claude register themselves for OAuth sign-in; "off" stops new apps. A person must approve every app either way. */
    OAUTH_REGISTRATION: z
      .enum(['open', 'off'], { error: 'OAUTH_REGISTRATION must be open or off.' })
      .default('open'),
    /** Comma-separated hosts an app may return to after sign-in (for example claude.ai). Empty means any https address, loopback and app links. */
    OAUTH_REDIRECT_HOSTS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** Return hosts shown as a known app on the consent screen. */
    OAUTH_KNOWN_HOSTS: z
      .string()
      .default('claude.ai,claude.com')
      .transform((v) =>
        v
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** Minutes an OAuth access token works before the app must refresh it. 5 to 1440. */
    OAUTH_ACCESS_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
    /** Days a connection lasts before the person must approve the app again. 1 to 365. */
    OAUTH_GRANT_DAYS: z.coerce.number().int().min(1).max(365).default(90),
    /** Optional text kept for the health page: shows whether a license key is set. */
    LICENSE_KEY: z.string().optional(),
    /** 32 random bytes, base64. Encrypts secret test variables. Generate with: openssl rand -base64 32 */
    ENCRYPTION_KEY: z
      .string()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : undefined)),
  })
  .superRefine((env, ctx) => {
    if (env.ENCRYPTION_KEY && Buffer.from(env.ENCRYPTION_KEY, 'base64').length !== 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENCRYPTION_KEY'],
        message:
          'ENCRYPTION_KEY must be 32 random bytes in base64. Generate one with: openssl rand -base64 32',
      });
    }
    if (env.NODE_ENV === 'production' && !env.ENCRYPTION_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENCRYPTION_KEY'],
        message:
          'Set ENCRYPTION_KEY in .env (it encrypts secret variables). Generate one with: openssl rand -base64 32',
      });
    }
    if (env.NODE_ENV === 'production' && !env.BETTER_AUTH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['BETTER_AUTH_SECRET'],
        message:
          'Set BETTER_AUTH_SECRET (at least 16 characters) in .env. install.sh generates one.',
      });
    }
  });
export type Env = z.infer<typeof EnvSchema>;
export const loadEnv = (source: NodeJS.ProcessEnv = process.env): Env => EnvSchema.parse(source);
