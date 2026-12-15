import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { OpenAPIObject } from 'openapi3-ts/oas31';
import { z } from './zod.js';
import { ErrorResponseSchema } from './errors.js';
import { HealthResponseSchema, ReadyResponseSchema } from './health.js';
import * as A from './accounts.js';

/** Add each new endpoint here. This registry is the single source for OpenAPI and the typed client. */
export function buildRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health',
    operationId: 'getHealth',
    summary: 'Liveness check',
    tags: ['system'],
    responses: {
      200: { description: 'The API process is running', ...json(HealthResponseSchema) },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/ready',
    operationId: 'getReady',
    summary: 'Readiness check (database reachable)',
    tags: ['system'],
    responses: {
      200: { description: 'Ready to serve traffic', ...json(ReadyResponseSchema) },
      503: { description: 'Not ready', ...json(ReadyResponseSchema) },
    },
  });

  type Method = 'get' | 'post' | 'patch' | 'delete';
  const idParam = (name: string) => z.object({ [name]: z.string() });
  const errors = {
    400: { description: 'Invalid request', ...json(ErrorResponseSchema) },
    401: { description: 'Not signed in', ...json(ErrorResponseSchema) },
    403: { description: 'Not allowed for your role', ...json(ErrorResponseSchema) },
    404: { description: 'Not found', ...json(ErrorResponseSchema) },
    409: { description: 'Conflict', ...json(ErrorResponseSchema) },
  };
  const route = (
    method: Method,
    path: string,
    operationId: string,
    summary: string,
    tag: string,
    opts: {
      params?: string;
      query?: z.ZodObject<z.ZodRawShape>;
      body?: z.ZodType;
      ok?: z.ZodType;
      status?: number;
    } = {},
  ) =>
    registry.registerPath({
      method,
      path,
      operationId,
      summary,
      tags: [tag],
      request: {
        ...(opts.params ? { params: idParam(opts.params) } : {}),
        ...(opts.query ? { query: opts.query } : {}),
        ...(opts.body
          ? { body: { required: true, content: { 'application/json': { schema: opts.body } } } }
          : {}),
      },
      responses: {
        [opts.status ?? 200]: opts.ok
          ? { description: 'Success', ...json(opts.ok) }
          : { description: 'Success' },
        ...errors,
      },
    });

  route('get', '/api/v1/setup/status', 'getSetupStatus', 'Has the install wizard run?', 'setup', {
    ok: A.SetupStatusSchema,
  });
  route(
    'post',
    '/api/v1/setup',
    'runSetup',
    'Create the first admin, organization and sample project (works once)',
    'setup',
    {
      body: A.SetupRequestSchema,
      ok: A.SetupResponseSchema,
      status: 201,
    },
  );
  route('get', '/api/v1/me', 'getMe', 'The signed-in user and their organization', 'me', {
    ok: A.MeSchema,
  });
  route('patch', '/api/v1/me', 'updateMe', 'Change your display name', 'me', {
    body: A.UpdateMeSchema,
    ok: A.MeSchema,
  });
  route(
    'patch',
    '/api/v1/organizations/{orgId}',
    'updateOrganization',
    'Rename or set the logo',
    'organizations',
    {
      params: 'orgId',
      body: A.UpdateOrganizationSchema,
      ok: A.OrganizationSchema,
    },
  );
  route(
    'get',
    '/api/v1/organizations/{orgId}/audit-events',
    'listAuditEvents',
    'Audit log',
    'organizations',
    {
      params: 'orgId',
      query: z.object({
        action: z.string().optional(),
        actorUserId: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
      ok: A.AuditEventListSchema,
    },
  );
  route('get', '/api/v1/organizations/{orgId}/members', 'listMembers', 'List members', 'members', {
    params: 'orgId',
    ok: A.MemberListSchema,
  });
  route(
    'patch',
    '/api/v1/members/{memberId}',
    'updateMemberRole',
    'Change a member role',
    'members',
    {
      params: 'memberId',
      body: A.UpdateMemberSchema,
      ok: A.MemberSchema,
    },
  );
  route('delete', '/api/v1/members/{memberId}', 'removeMember', 'Remove a member', 'members', {
    params: 'memberId',
  });
  route(
    'post',
    '/api/v1/members/{memberId}/reset-link',
    'createResetLink',
    'Create a one-time password reset link for a member',
    'members',
    {
      params: 'memberId',
      ok: A.ResetLinkSchema,
    },
  );
  route(
    'post',
    '/api/v1/organizations/{orgId}/transfer-ownership',
    'transferOwnership',
    'Make another member an Owner and step down',
    'members',
    {
      params: 'orgId',
      body: A.TransferOwnershipSchema,
    },
  );
  route(
    'get',
    '/api/v1/organizations/{orgId}/invitations',
    'listInvitations',
    'List invitations',
    'invitations',
    {
      params: 'orgId',
      ok: A.InvitationListSchema,
    },
  );
  route(
    'post',
    '/api/v1/organizations/{orgId}/invitations',
    'createInvitation',
    'Invite someone by copyable link',
    'invitations',
    {
      params: 'orgId',
      body: A.CreateInvitationSchema,
      ok: A.InvitationWithLinkSchema,
      status: 201,
    },
  );
  route(
    'post',
    '/api/v1/invitations/{invitationId}/revoke',
    'revokeInvitation',
    'Revoke an invitation',
    'invitations',
    {
      params: 'invitationId',
    },
  );
  route(
    'post',
    '/api/v1/invitations/{invitationId}/resend',
    'resendInvitation',
    'New link and a fresh 7 days',
    'invitations',
    {
      params: 'invitationId',
      ok: A.InvitationWithLinkSchema,
    },
  );
  route(
    'get',
    '/api/v1/invitations/lookup',
    'lookupInvitation',
    'Check an invitation link',
    'invitations',
    {
      query: z.object({ token: z.string() }),
      ok: A.InvitationLookupSchema,
    },
  );
  route(
    'post',
    '/api/v1/invitations/accept',
    'acceptInvitation',
    'Create your account from an invitation',
    'invitations',
    {
      body: A.AcceptInvitationSchema,
    },
  );
  registry.register('ErrorResponse', ErrorResponseSchema);
  return registry;
}

export function buildOpenApiDocument(version = '0.1.0'): OpenAPIObject {
  const registry = buildRegistry();
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'FlowTest API', version },
    servers: [{ url: '/' }],
  });
}
