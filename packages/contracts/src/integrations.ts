import { z } from './zod.js';

// ---- API tokens (for CI jobs and the Claude connector) ----
export const TOKEN_SCOPES = ['run', 'read', 'write'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const ApiTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** First characters, to tell tokens apart. The full token is shown only when it is created. */
  prefix: z.string(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  /** "mcp/<tool>" when the last call came through the Claude connector, so people can see Claude really used it. */
  lastClient: z.string().nullable(),
  revoked: z.boolean(),
  /** "run" starts and reads runs, "read" looks at projects, tests and results, "write" also changes tests and suites. */
  scopes: z.array(z.enum(TOKEN_SCOPES)),
  /** Empty means every project of the organization. */
  projectIds: z.array(z.string()),
});
export const ApiTokenListSchema = z.object({ items: z.array(ApiTokenSchema) });
export const CreateApiTokenSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name, for example "GitHub Actions".').max(80),
  scopes: z
    .array(z.enum(TOKEN_SCOPES))
    .min(1, 'Choose at least one thing the token may do.')
    .default(['run']),
  /** Leave empty for every project, or list the projects this token may touch. */
  projectIds: z.array(z.string()).max(200).default([]),
});
export const CreatedApiTokenSchema = ApiTokenSchema.extend({
  /** Copy it now: it cannot be shown again. */
  token: z.string(),
});

/** Version note on a test Claude created through the connector. The editor shows a "please review" banner while it is the only version. */
export const CLAUDE_DRAFT_NOTE = 'Written by Claude. Review before relying on it.';

// ---- notification channels ----
export const NOTIFICATION_KINDS = ['WEBHOOK', 'EMAIL'] as const;
export const NOTIFICATION_FORMATS = ['JSON', 'SLACK'] as const;

export const NotificationChannelSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  kind: z.enum(NOTIFICATION_KINDS),
  format: z.enum(NOTIFICATION_FORMATS),
  target: z.string(),
  hasSecret: z.boolean(),
  onlyFailures: z.boolean(),
  enabled: z.boolean(),
  lastStatus: z.string().nullable(),
  lastAttemptAt: z.string().nullable(),
});
export const NotificationChannelListSchema = z.object({
  items: z.array(NotificationChannelSchema),
  /** False when the install has no SMTP server set, so email channels cannot send yet. */
  emailAvailable: z.boolean(),
});
export const CreateNotificationChannelSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name for this channel.').max(80),
  kind: z.enum(NOTIFICATION_KINDS),
  format: z.enum(NOTIFICATION_FORMATS).default('JSON'),
  target: z.string().trim().min(1, 'Enter a web address or email address.').max(500),
  /** Webhooks only: the receiver can check the X-FlowTest-Signature header with it. */
  secret: z.string().max(200).optional(),
  onlyFailures: z.boolean().default(true),
  enabled: z.boolean().default(true),
});
export const UpdateNotificationChannelSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  format: z.enum(NOTIFICATION_FORMATS).optional(),
  target: z.string().trim().min(1).max(500).optional(),
  secret: z.string().max(200).nullable().optional(),
  onlyFailures: z.boolean().optional(),
  enabled: z.boolean().optional(),
});
export const TestNotificationResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});

export const REPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export const ReportQuerySchema = z.object({ format: z.enum(REPORT_FORMATS).default('csv') });
