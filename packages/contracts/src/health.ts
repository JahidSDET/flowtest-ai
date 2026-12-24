import { z } from './zod.js';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  uptimeSeconds: z.number(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** Who runs this install, for the privacy and terms page. Both are null until the install owner sets them. */
export const OperatorInfoSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
});
export type OperatorInfo = z.infer<typeof OperatorInfoSchema>;

export const ReadyResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({ database: z.enum(['up', 'down']) }),
});
export type ReadyResponse = z.infer<typeof ReadyResponseSchema>;
