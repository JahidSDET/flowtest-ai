import { z } from './zod.js';
import { ROLES } from './permissions.js';

export const RoleSchema = z.enum(ROLES);
const Email = z.string().trim().toLowerCase().email('Enter a valid email address.');
const Password = z
  .string()
  .min(10, 'Use at least 10 characters for the password.')
  .max(128, 'Use at most 128 characters for the password.');
const Name = z.string().trim().min(1, 'Enter a name.').max(100);

export const SetupStatusSchema = z.object({ setupComplete: z.boolean() });

export const SetupRequestSchema = z.object({
  adminName: Name,
  adminEmail: Email,
  adminPassword: Password,
  organizationName: z.string().trim().min(2, 'Enter an organization name.').max(100),
  createSampleProject: z.boolean().default(true),
});
export const SetupResponseSchema = z.object({ organizationId: z.string() });

export const OrganizationSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  logo: z.string().nullable(),
  /** Brand color for buttons and links, like #2563eb. null keeps the default. */
  accentColor: z.string().nullable(),
});

export const MeSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  organization: OrganizationSchema.nullable(),
  role: RoleSchema.nullable(),
});
export const UpdateMeSchema = z.object({ name: Name });

export const UpdateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  logo: z
    .string()
    .url()
    .max(500)
    .refine((v) => /^https?:\/\//i.test(v), 'Use a logo address that starts with https://.')
    .nullable()
    .optional(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a color like #2563eb.')
    .nullable()
    .optional(),
});

export const MemberSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: RoleSchema,
  createdAt: z.string(),
});
export const MemberListSchema = z.object({ items: z.array(MemberSchema) });
export const UpdateMemberSchema = z.object({ role: RoleSchema });
export const TransferOwnershipSchema = z.object({ memberId: z.string() });

export const InvitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: RoleSchema,
  status: z.enum(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']),
  expiresAt: z.string(),
  createdAt: z.string(),
});
export const InvitationListSchema = z.object({ items: z.array(InvitationSchema) });
export const CreateInvitationSchema = z.object({ email: Email, role: RoleSchema });
/** The link is only returned when an invitation is created or resent; it is never stored. */
export const InvitationWithLinkSchema = z.object({
  invitation: InvitationSchema,
  link: z.string(),
});
export const InvitationLookupSchema = z.object({
  organizationName: z.string(),
  email: z.string(),
  role: RoleSchema,
});
export const AcceptInvitationSchema = z.object({
  token: z.string().min(10),
  name: Name,
  password: Password,
});

export const ResetLinkSchema = z.object({ link: z.string() });

export const AuditEventSchema = z.object({
  id: z.string(),
  action: z.string(),
  actorUserId: z.string().nullable(),
  actorName: z.string().nullable(),
  resourceType: z.string().nullable(),
  resourceId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export const AuditEventListSchema = z.object({
  items: z.array(AuditEventSchema),
  nextCursor: z.string().nullable(),
});

export const AUDIT_ACTIONS = [
  'setup.completed',
  'auth.sign_in',
  'auth.password_reset',
  'member.role_changed',
  'member.removed',
  'ownership.transferred',
  'invitation.created',
  'invitation.resent',
  'invitation.revoked',
  'invitation.accepted',
  'organization.updated',
  'project.created',
  'project.updated',
  'project.sign_in_set',
  'project.saved_login_forgotten',
  'project.archived',
  'project.unarchived',
  'project.deleted',
  'environment.created',
  'environment.updated',
  'environment.headers_updated',
  'environment.deleted',
  'variable.created',
  'variable.updated',
  'variable.saved',
  'variable.deleted',
  'variable.revealed',
  'suite.created',
  'suite.updated',
  'suite.deleted',
  'tag.created',
  'tag.deleted',
  'test.created',
  'test.updated',
  'test.archived',
  'test.reviewed',
  'test.deleted',
  'test.unarchived',
  'test.version_saved',
  'test.version_restored',
  'test.bulk_updated',
  'recording.finished',
  'recording.discarded',
  'step_group.created',
  'step_group.updated',
  'step_group.archived',
  'step_group.unarchived',
  'custom_item.created',
  'custom_item.updated',
  'custom_item.archived',
  'custom_item.unarchived',
  'custom_item.deleted',
  'custom_item.draft_saved',
  'custom_item.tried',
  'custom_item.published',
  'step_group.deleted',
  'step_group.version_saved',
  'step_group.version_restored',
  'page.created',
  'page.updated',
  'page.archived',
  'page.unarchived',
  'element.created',
  'element.deleted',
  'element.updated',
  'element.archived',
  'element.unarchived',
  'element.version_saved',
  'element.version_restored',
  'tests.organized',
  'tests.organize_undone',
  'data_table.created',
  'data_table.updated',
  'data_table.deleted',
  'export.created',
  'run.started',
  'run.cancelled',
  'run.deleted',
  'suite_run.started',
  'api_token.created',
  'api_token.revoked',
  'oauth.client_registered',
  'oauth.approved',
  'oauth.denied',
  'oauth.revoked',
  'oauth.refresh_reused',
  'oauth.code_reused',
  'notification_channel.created',
  'notification_channel.updated',
  'notification_channel.deleted',
  'schedule.created',
  'schedule.updated',
  'schedule.deleted',
  'bundle.exported',
  'bundle.imported',
  'ai.settings_updated',
  'ai.connection_tested',
  'git.connected',
  'git.disconnected',
  'git.pushed',
  'git.push_failed',
  'settings.parallel_runs',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
