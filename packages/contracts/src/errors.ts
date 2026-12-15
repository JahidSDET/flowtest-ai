import { z } from './zod.js';

/** Every API error uses this shape so the web app and clients can show helpful messages. */
export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string().describe('Stable machine-readable code, e.g. NOT_FOUND'),
    message: z.string().describe('Plain-language message that says how to fix the problem'),
    requestId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
