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
  })
  .superRefine((env, ctx) => {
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
