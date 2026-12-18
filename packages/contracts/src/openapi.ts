import { z } from './zod.js';

const Source = {
  /** The text of an OpenAPI 3 or Swagger 2 file (JSON or YAML). */
  content: z.string().max(5_000_000).optional(),
  /** Or an address to fetch it from. Owner or Admin only. */
  url: z.string().trim().max(500).optional(),
  /** Compare with, and import into, a suite made by an earlier import. */
  suiteId: z.string().optional(),
  /** contract: one test per operation that checks the status and the answer against the description. security: negative tests (no sign-in, missing fields, wrong types, broken body) that expect the API to refuse. */
  mode: z.enum(['contract', 'security']).default('contract'),
};
const oneSource = (v: { content?: string | undefined; url?: string | undefined }) =>
  Boolean(v.content?.trim()) !== Boolean(v.url?.trim());
const oneSourceMessage = {
  message: 'Choose a file or enter an address, not both and not neither.',
};

export const PreviewOpenApiSchema = z.object(Source).refine(oneSource, oneSourceMessage);
export const ImportOpenApiSchema = z
  .object({
    ...Source,
    /** Name for a new suite. Default: the API's title. */
    suiteName: z.string().trim().min(1).max(120).optional(),
    /** Only these operations (keys like "GET /pets/{id}"). Default: all. */
    keys: z.array(z.string()).max(2000).optional(),
  })
  .refine(oneSource, oneSourceMessage);

export const OPENAPI_STATES = ['new', 'unchanged', 'changed', 'edited'] as const;
export const OpenApiOperationSchema = z.object({
  key: z.string(),
  method: z.string(),
  path: z.string(),
  summary: z.string(),
  tag: z.string(),
  /** new: no test yet. unchanged: the test matches. changed: the API changed and the test is untouched, so it can be updated. edited: the API changed and someone edited the test, so it is kept. */
  state: z.enum(OPENAPI_STATES),
});
export const OpenApiPreviewSchema = z.object({
  title: z.string(),
  version: z.string(),
  serverUrl: z.string().nullable(),
  operations: z.array(OpenApiOperationSchema),
  /** Tests from an earlier import whose operation is no longer in the file. They are not deleted. */
  removed: z.array(z.string()),
});
export const OpenApiResultSchema = z.object({
  suiteId: z.string(),
  suiteName: z.string(),
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  /** Operations that changed but whose test was edited by a person, so it was left alone. */
  kept: z.array(z.string()),
  removed: z.array(z.string()),
});
export type PreviewOpenApiInput = z.output<typeof PreviewOpenApiSchema>;
export type ImportOpenApiInput = z.output<typeof ImportOpenApiSchema>;
export type OpenApiPreview = z.output<typeof OpenApiPreviewSchema>;
export type OpenApiResult = z.output<typeof OpenApiResultSchema>;
