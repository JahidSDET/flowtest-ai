import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { OpenAPIObject } from 'openapi3-ts/oas31';
import { z } from './zod.js';
import { ErrorResponseSchema } from './errors.js';
import { HealthResponseSchema, OperatorInfoSchema, ReadyResponseSchema } from './health.js';
import * as A from './accounts.js';
import * as L from './library.js';
import * as R from './recordings.js';
import * as U from './runs.js';
import * as OA from './openapi.js';
import * as PW from './playwright-import.js';
import * as DB from './dashboards.js';
import * as I from './integrations.js';
import * as O from './overview.js';
import * as G from './git.js';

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

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/operator',
    operationId: 'getOperator',
    summary: 'Who runs this install (name and contact for the privacy page)',
    tags: ['system'],
    responses: {
      200: { description: 'Operator details, null when not set', ...json(OperatorInfoSchema) },
    },
  });

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const idParam = (names: string | string[]) =>
    z.object(Object.fromEntries([names].flat().map((n) => [n, z.string()])));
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
      params?: string | string[];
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

  // ---- projects ----
  route('get', '/api/v1/projects', 'listProjects', 'Projects in your organization', 'projects', {
    query: L.ProjectListQuerySchema,
    ok: L.ProjectListSchema,
  });
  route('post', '/api/v1/projects', 'createProject', 'Create a project', 'projects', {
    body: L.CreateProjectSchema,
    ok: L.ProjectSchema,
    status: 201,
  });
  route('get', '/api/v1/projects/{projectId}', 'getProject', 'One project', 'projects', {
    params: 'projectId',
    ok: L.ProjectSchema,
  });
  route(
    'patch',
    '/api/v1/projects/{projectId}',
    'updateProject',
    'Rename or describe a project',
    'projects',
    { params: 'projectId', body: L.UpdateProjectSchema, ok: L.ProjectSchema },
  );
  route(
    'put',
    '/api/v1/projects/{projectId}/sign-in',
    'setProjectSignIn',
    'Choose the test that signs in, for tests that start signed in',
    'projects',
    { params: 'projectId', body: L.SetSignInSchema, ok: L.ProjectSchema },
  );
  route(
    'delete',
    '/api/v1/projects/{projectId}/saved-login',
    'forgetSavedLogin',
    'Forget the saved login so the next run signs in again',
    'projects',
    { params: 'projectId', status: 204 },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/archive',
    'archiveProject',
    'Archive a project (Admins and Owners)',
    'projects',
    { params: 'projectId', ok: L.ProjectSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/unarchive',
    'unarchiveProject',
    'Bring an archived project back',
    'projects',
    { params: 'projectId', ok: L.ProjectSchema },
  );

  route(
    'delete',
    '/api/v1/projects/{projectId}',
    'deleteProject',
    'Delete a project with everything in it (Admins and Owners)',
    'projects',
    { params: 'projectId', status: 204 },
  );

  // ---- environments and variables ----
  route(
    'get',
    '/api/v1/projects/{projectId}/environments',
    'listEnvironments',
    'Environments of a project',
    'environments',
    { params: 'projectId', ok: L.EnvironmentListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/environments',
    'createEnvironment',
    'Add an environment',
    'environments',
    { params: 'projectId', body: L.CreateEnvironmentSchema, ok: L.EnvironmentSchema, status: 201 },
  );
  route(
    'patch',
    '/api/v1/environments/{environmentId}',
    'updateEnvironment',
    'Change an environment',
    'environments',
    { params: 'environmentId', body: L.UpdateEnvironmentSchema, ok: L.EnvironmentSchema },
  );
  route(
    'delete',
    '/api/v1/environments/{environmentId}',
    'deleteEnvironment',
    'Remove an environment and its variables',
    'environments',
    { params: 'environmentId', status: 204 },
  );
  route(
    'get',
    '/api/v1/environments/{environmentId}/headers',
    'listEnvironmentHeaders',
    'Request headers an environment adds, changes or removes (secret values are masked)',
    'environments',
    { params: 'environmentId', ok: L.EnvironmentHeaderListSchema },
  );
  route(
    'put',
    '/api/v1/environments/{environmentId}/headers',
    'setEnvironmentHeaders',
    'Save the request headers of an environment (replaces the whole list)',
    'environments',
    {
      params: 'environmentId',
      body: L.SetEnvironmentHeadersSchema,
      ok: L.EnvironmentHeaderListSchema,
    },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/variables',
    'listVariables',
    'Variables of a project (secret values are masked)',
    'variables',
    { params: 'projectId', query: L.VariableListQuerySchema, ok: L.VariableListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/variables',
    'createVariable',
    'Add a variable',
    'variables',
    { params: 'projectId', body: L.CreateVariableSchema, ok: L.VariableSchema, status: 201 },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/variables/bulk',
    'saveVariables',
    'Add or update many variables at once (an existing name gets the new value)',
    'variables',
    { params: 'projectId', body: L.SaveVariablesSchema, ok: L.SaveVariablesResultSchema },
  );
  route(
    'patch',
    '/api/v1/variables/{variableId}',
    'updateVariable',
    'Change a variable',
    'variables',
    { params: 'variableId', body: L.UpdateVariableSchema, ok: L.VariableSchema },
  );
  route(
    'delete',
    '/api/v1/variables/{variableId}',
    'deleteVariable',
    'Remove a variable',
    'variables',
    { params: 'variableId', status: 204 },
  );
  route(
    'post',
    '/api/v1/variables/{variableId}/reveal',
    'revealVariable',
    'Show a secret value (Admins and Owners; recorded in the audit log)',
    'variables',
    { params: 'variableId', ok: L.RevealedVariableSchema },
  );

  // ---- suites and tags ----
  route(
    'get',
    '/api/v1/projects/{projectId}/suites',
    'listSuites',
    'Suites of a project',
    'suites',
    { params: 'projectId', ok: L.SuiteListSchema },
  );
  route('post', '/api/v1/projects/{projectId}/suites', 'createSuite', 'Add a suite', 'suites', {
    params: 'projectId',
    body: L.CreateSuiteSchema,
    ok: L.SuiteSchema,
    status: 201,
  });
  route(
    'post',
    '/api/v1/projects/{projectId}/suites/reorder',
    'reorderSuites',
    'Set the order of suites inside a parent',
    'suites',
    { params: 'projectId', body: L.ReorderSchema },
  );
  route('patch', '/api/v1/suites/{suiteId}', 'updateSuite', 'Rename or move a suite', 'suites', {
    params: 'suiteId',
    body: L.UpdateSuiteSchema,
    ok: L.SuiteSchema,
  });
  route('delete', '/api/v1/suites/{suiteId}', 'deleteSuite', 'Remove an empty suite', 'suites', {
    params: 'suiteId',
    status: 204,
  });
  route('get', '/api/v1/projects/{projectId}/tags', 'listTags', 'Tags of a project', 'tags', {
    params: 'projectId',
    ok: L.TagListSchema,
  });
  route('post', '/api/v1/projects/{projectId}/tags', 'createTag', 'Add a tag', 'tags', {
    params: 'projectId',
    body: L.CreateTagSchema,
    ok: L.TagSchema,
    status: 201,
  });
  route('delete', '/api/v1/tags/{tagId}', 'deleteTag', 'Remove a tag from every test', 'tags', {
    params: 'tagId',
    status: 204,
  });

  // ---- runs ----
  route(
    'get',
    '/api/v1/run-browsers',
    'listRunBrowsers',
    'The browsers tests can run in, and which of them this install has',
    'runs',
    { ok: U.RunBrowsersSchema },
  );
  route(
    'post',
    '/api/v1/tests/{testId}/runs',
    'startRun',
    'Run a test now; it joins the queue and a worker picks it up',
    'runs',
    { params: 'testId', body: U.StartRunSchema, ok: U.RunSchema, status: 201 },
  );
  route(
    'get',
    '/api/v1/tests/{testId}/runs',
    'listTestRuns',
    'The latest runs of a test, newest first',
    'runs',
    { params: 'testId', ok: U.RunListSchema },
  );
  route('get', '/api/v1/runs/{runId}', 'getRun', 'A run with every step result', 'runs', {
    params: 'runId',
    ok: U.RunDetailSchema,
  });
  route(
    'get',
    '/api/v1/projects/{projectId}/runs',
    'listProjectRuns',
    'Run history for a project, newest first, with filters',
    'runs',
    { params: 'projectId', query: U.RunHistoryQuerySchema, ok: U.RunHistorySchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/runs/delete',
    'deleteRuns',
    'Delete finished executions with their results, report data and screenshots',
    'runs',
    { params: 'projectId', body: U.DeleteRunsSchema, ok: U.DeleteRunsResultSchema },
  );
  registry.registerPath({
    method: 'get',
    path: '/api/v1/runs/{runId}/events',
    operationId: 'streamRun',
    summary:
      'Server-Sent Events: the full run detail each time it changes, until it finishes. Use GET /runs/{runId} to poll instead.',
    tags: ['runs'],
    request: { params: idParam('runId') },
    responses: {
      200: {
        description: 'An event stream; each `data:` line is a RunDetail JSON object',
        content: { 'text/event-stream': { schema: z.string() } },
      },
      ...errors,
    },
  });
  route(
    'get',
    '/api/v1/organizations/{orgId}/run-stats',
    'getRunStats',
    'Queue and worker health: waiting and running runs, last 24 hours',
    'runs',
    { params: 'orgId', ok: U.RunStatsSchema },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/schedules',
    'listSchedules',
    'Scheduled runs of a project',
    'schedules',
    { params: 'projectId', ok: U.ScheduleListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/schedules',
    'createSchedule',
    'Run a test or suite on a timer',
    'schedules',
    { params: 'projectId', body: U.CreateScheduleSchema, ok: U.ScheduleSchema, status: 201 },
  );
  route(
    'patch',
    '/api/v1/schedules/{scheduleId}',
    'updateSchedule',
    'Change or pause a schedule',
    'schedules',
    { params: 'scheduleId', body: U.UpdateScheduleSchema, ok: U.ScheduleSchema },
  );
  route(
    'delete',
    '/api/v1/schedules/{scheduleId}',
    'deleteSchedule',
    'Remove a schedule',
    'schedules',
    {
      params: 'scheduleId',
      status: 204,
    },
  );
  // ---- git (one-way push of the Playwright script) ----
  route(
    'get',
    '/api/v1/projects/{projectId}/git',
    'getGit',
    'The Git connection of a project and how many tests changed since the last push',
    'git',
    { params: 'projectId', ok: G.GitStateSchema },
  );
  route(
    'put',
    '/api/v1/projects/{projectId}/git',
    'connectGit',
    'Connect a repository (Owners and Admins). Secrets are stored encrypted and never returned.',
    'git',
    { params: 'projectId', body: G.ConnectGitSchema, ok: G.GitConnectionSchema },
  );
  route(
    'delete',
    '/api/v1/projects/{projectId}/git',
    'disconnectGit',
    'Forget the repository and its sign-in (nothing in the repository changes)',
    'git',
    { params: 'projectId', status: 204 },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/git/test',
    'testGit',
    'Check the address and sign-in, and list the branches',
    'git',
    { params: 'projectId', ok: G.GitTestResultSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/git/push',
    'pushGit',
    'Push the Playwright script straight to the branch, or to a new branch with a pull request',
    'git',
    { params: 'projectId', body: G.GitPushRequestSchema, ok: G.GitPushResultSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/git/preview',
    'previewGit',
    'Show which files a push would add, change or remove, with a diff, without pushing',
    'git',
    { params: 'projectId', body: G.GitPushRequestSchema, ok: G.GitPreviewSchema },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/git/history',
    'listGitPushes',
    'Recent pushes',
    'git',
    { params: 'projectId', ok: G.GitHistorySchema },
  );

  route(
    'get',
    '/api/v1/organizations/{orgId}/api-tokens',
    'listApiTokens',
    'API tokens for CI jobs',
    'integrations',
    { params: 'orgId', query: I.ApiTokenListQuerySchema, ok: I.ApiTokenListSchema },
  );
  route(
    'post',
    '/api/v1/organizations/{orgId}/api-tokens',
    'createApiToken',
    'Create an API token for a CI job or the Claude connector, with the scopes and projects you choose. Shown once.',
    'integrations',
    { params: 'orgId', body: I.CreateApiTokenSchema, ok: I.CreatedApiTokenSchema, status: 201 },
  );
  route(
    'delete',
    '/api/v1/api-tokens/{tokenId}',
    'revokeApiToken',
    'Stop an API token working',
    'integrations',
    {
      params: 'tokenId',
      status: 204,
    },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/organize/preview',
    'previewOrganize',
    'Organize my tests, dry run: which pages and elements the inline locators would become. Changes nothing.',
    'library',
    { params: 'projectId', ok: L.OrganizePlanSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/organize/apply',
    'applyOrganize',
    'Organize my tests: create the reviewed pages and elements and add a new version of each changed test',
    'library',
    { params: 'projectId', body: L.OrganizeApplySchema, ok: L.OrganizeResultSchema },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/organize/runs',
    'listOrganizeRuns',
    'Earlier organize runs, newest first, for undo',
    'library',
    { params: 'projectId', ok: L.OrganizeRunListSchema },
  );
  route(
    'post',
    '/api/v1/organize-runs/{runId}/undo',
    'undoOrganize',
    'Undo an organize run: tests go back to how they were (newer edits are kept), unused new elements are archived',
    'library',
    { params: 'runId', ok: L.OrganizeResultSchema },
  );
  route(
    'get',
    '/api/v1/oauth/requests/{requestId}',
    'getOAuthConsent',
    'What an app asks to do, for the consent screen. Needs a signed-in session, not an API token.',
    'integrations',
    { params: 'requestId', ok: I.OAuthConsentSchema },
  );
  route(
    'post',
    '/api/v1/oauth/requests/{requestId}/decision',
    'decideOAuthConsent',
    'Allow or deny an app. Returns where to send the browser.',
    'integrations',
    { params: 'requestId', body: I.OAuthDecisionSchema, ok: I.OAuthDecisionResultSchema },
  );
  route(
    'get',
    '/api/v1/connected-apps',
    'listConnectedApps',
    'Apps you allowed to sign in (Owners and Admins also see everyone else in the organization)',
    'integrations',
    { ok: I.ConnectedAppListSchema },
  );
  route(
    'delete',
    '/api/v1/connected-apps/{grantId}',
    'revokeConnectedApp',
    'Disconnect an app: every token it holds stops working at once',
    'integrations',
    { params: 'grantId', status: 204 },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/notification-channels',
    'listNotificationChannels',
    'Where run results are sent',
    'integrations',
    { params: 'projectId', ok: I.NotificationChannelListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/notification-channels',
    'createNotificationChannel',
    'Send run results to a webhook or email',
    'integrations',
    {
      params: 'projectId',
      body: I.CreateNotificationChannelSchema,
      ok: I.NotificationChannelSchema,
      status: 201,
    },
  );
  route(
    'patch',
    '/api/v1/notification-channels/{channelId}',
    'updateNotificationChannel',
    'Change or pause a channel',
    'integrations',
    {
      params: 'channelId',
      body: I.UpdateNotificationChannelSchema,
      ok: I.NotificationChannelSchema,
    },
  );
  route(
    'delete',
    '/api/v1/notification-channels/{channelId}',
    'deleteNotificationChannel',
    'Remove a channel',
    'integrations',
    { params: 'channelId', status: 204 },
  );
  route(
    'post',
    '/api/v1/notification-channels/{channelId}/test',
    'testNotificationChannel',
    'Send a sample message to check the channel works',
    'integrations',
    { params: 'channelId', ok: I.TestNotificationResultSchema },
  );
  for (const [path, id, what] of [
    ['/api/v1/runs/{runId}/report', 'runId', 'a run'],
    ['/api/v1/suite-runs/{suiteRunId}/report', 'suiteRunId', 'a suite run'],
  ] as const) {
    registry.registerPath({
      method: 'get',
      path,
      operationId: id === 'runId' ? 'downloadRunReport' : 'downloadSuiteRunReport',
      summary: `Download a report of ${what} as CSV, Excel, PDF, HTML or JUnit XML`,
      tags: ['reports'],
      request: { params: idParam(id), query: I.ReportQuerySchema },
      responses: {
        200: {
          description: 'The report file',
          content: {
            'text/csv': { schema: z.string() },
            'application/xml': { schema: z.string() },
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
              schema: z.string().openapi({ format: 'binary' }),
            },
            'application/pdf': { schema: z.string().openapi({ format: 'binary' }) },
            'text/html': { schema: z.string() },
          },
        },
        ...errors,
      },
    });
  }
  route(
    'post',
    '/api/v1/suites/{suiteId}/runs',
    'startSuiteRun',
    'Run every test in a suite (and its sub-suites)',
    'runs',
    { params: 'suiteId', body: U.StartRunSchema, ok: U.SuiteRunSchema, status: 201 },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/tag-runs',
    'startTagRun',
    'Run every test that has one of the chosen tags',
    'runs',
    { params: 'projectId', body: U.StartTagRunSchema, ok: U.SuiteRunSchema, status: 201 },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/suite-runs',
    'listSuiteRuns',
    'Recent suite runs of a project, newest first, with name, date and totals',
    'runs',
    { params: 'projectId', query: U.SuiteRunListQuerySchema, ok: U.SuiteRunListSchema },
  );
  route(
    'get',
    '/api/v1/suite-runs/{suiteRunId}',
    'getSuiteRun',
    'A suite run with each test run in it',
    'runs',
    { params: 'suiteRunId', ok: U.SuiteRunSchema },
  );
  route(
    'delete',
    '/api/v1/suite-runs/{suiteRunId}',
    'deleteSuiteRun',
    'Delete a finished suite run with its test runs, results, report data and screenshots',
    'runs',
    { params: 'suiteRunId', status: 204 },
  );
  route(
    'post',
    '/api/v1/suite-runs/{suiteRunId}/cancel',
    'cancelSuiteRun',
    'Stop every run in the suite run that has not finished',
    'runs',
    { params: 'suiteRunId', ok: U.SuiteRunSchema },
  );
  route(
    'post',
    '/api/v1/runs/{runId}/cancel',
    'cancelRun',
    'Stop a queued or running run',
    'runs',
    { params: 'runId', ok: U.RunSchema },
  );

  // ---- recorder ----
  route(
    'post',
    '/api/v1/projects/{projectId}/recordings',
    'createRecording',
    'Start a recording from the Chrome extension',
    'recordings',
    { params: 'projectId', body: R.CreateRecordingSchema, ok: R.RecordingSchema, status: 201 },
  );
  route(
    'get',
    '/api/v1/recordings/{recordingId}',
    'getRecording',
    'Where a recording stands, so the extension can resume',
    'recordings',
    { params: 'recordingId', ok: R.RecordingSchema },
  );
  route(
    'post',
    '/api/v1/recordings/{recordingId}/events',
    'postRecordingEvents',
    'Send recorded steps in order; a resend of the same sequence numbers changes nothing',
    'recordings',
    { params: 'recordingId', body: R.PostEventsSchema, ok: R.PostEventsResultSchema },
  );
  registry.registerPath({
    method: 'put',
    path: '/api/v1/recordings/{recordingId}/screenshots/{stepId}',
    operationId: 'putRecordingScreenshot',
    summary:
      'Upload the screenshot for a step (PNG or JPEG, up to 4 MB); sending it again replaces it',
    tags: ['recordings'],
    request: {
      params: idParam(['recordingId', 'stepId']),
      body: {
        required: true,
        content: {
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
    },
    responses: {
      200: { description: 'Stored', ...json(R.ArtifactSchema) },
      ...errors,
    },
  });
  route(
    'post',
    '/api/v1/recordings/{recordingId}/finish',
    'finishRecording',
    'Turn the recording into a draft test',
    'recordings',
    { params: 'recordingId', body: R.FinishRecordingSchema, ok: R.FinishRecordingResultSchema },
  );
  route(
    'post',
    '/api/v1/recordings/{recordingId}/add-to-test',
    'addRecordingToTest',
    'End the recording and hand its steps to a test being edited; the test is saved by the editor',
    'recordings',
    {
      params: 'recordingId',
      body: R.AddRecordingToTestSchema,
      ok: R.AddRecordingToTestResultSchema,
    },
  );
  route(
    'post',
    '/api/v1/recordings/{recordingId}/discard',
    'discardRecording',
    'Throw a recording away',
    'recordings',
    { params: 'recordingId', ok: R.RecordingSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/live-recordings',
    'startLiveRecording',
    'Open a browser on the worker and record what you do in it (the in-app recorder)',
    'recordings',
    {
      params: 'projectId',
      body: R.StartLiveRecordingSchema,
      ok: R.LiveRecordingSchema,
      status: 201,
    },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/page-looks',
    'lookAtPage',
    'Open one page in a private browser and read what is on it (elements, text, picture). Look only: nothing is clicked or typed.',
    'recordings',
    { params: 'projectId', body: R.LookAtPageSchema, ok: R.LookAtPageResultSchema },
  );
  registry.registerPath({
    method: 'get',
    path: '/api/v1/live-recordings/{recordingId}/stream',
    operationId: 'streamLiveRecording',
    summary:
      'Server-Sent Events from the recorder browser: `frame` (base64 JPEG), `info` (address and title), `steps` (the recorded steps in plain language) and `closed`',
    tags: ['recordings'],
    request: { params: idParam('recordingId') },
    responses: {
      200: {
        description: 'An event stream',
        content: { 'text/event-stream': { schema: z.string() } },
      },
      ...errors,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/runs/{runId}/watch',
    operationId: 'watchRun',
    summary:
      'Watch the browser of a queued or running test (Chromium and Edge). Server-Sent Events: `frame` (base64 JPEG), `info` (address and title), `status` (waiting, or a browser that cannot be shown) and `closed`. Look only.',
    tags: ['runs'],
    request: { params: idParam('runId') },
    responses: {
      200: {
        description: 'An event stream',
        content: { 'text/event-stream': { schema: z.string() } },
      },
      ...errors,
    },
  });
  route(
    'post',
    '/api/v1/live-recordings/{recordingId}/input',
    'sendLiveRecordingInput',
    'Click, type, scroll or navigate in the recorder browser',
    'recordings',
    { params: 'recordingId', body: R.LiveInputSchema, ok: z.object({ ok: z.boolean() }) },
  );
  route(
    'get',
    '/api/v1/tests/{testId}/screenshots',
    'listTestScreenshots',
    'Step screenshots saved with a test',
    'tests',
    { params: 'testId', ok: R.TestScreenshotsSchema },
  );
  registry.registerPath({
    method: 'get',
    path: '/api/v1/artifacts/{artifactId}/content',
    operationId: 'getArtifactContent',
    summary: 'Download a stored file (needs access to its project)',
    tags: ['artifacts'],
    request: { params: idParam('artifactId') },
    responses: {
      200: {
        description: 'The file',
        content: {
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
      ...errors,
    },
  });

  // ---- tests and versions ----
  route(
    'get',
    '/api/v1/projects/{projectId}/tests',
    'listTests',
    'Search and filter tests',
    'tests',
    { params: 'projectId', query: L.TestListQuerySchema, ok: L.TestListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/tests',
    'createTest',
    'Create a test (saved as version 1)',
    'tests',
    { params: 'projectId', body: L.CreateTestSchema, ok: L.TestDetailSchema, status: 201 },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/tests/reorder',
    'reorderTests',
    'Set the order of tests inside a suite',
    'tests',
    { params: 'projectId', body: L.ReorderSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/tests/bulk',
    'bulkUpdateTests',
    'Archive, move, tag or set the status of several tests',
    'tests',
    { params: 'projectId', body: L.BulkTestsSchema, ok: L.BulkResultSchema },
  );
  route('get', '/api/v1/tests/{testId}', 'getTest', 'A test with its current steps', 'tests', {
    params: 'testId',
    ok: L.TestDetailSchema,
  });
  route(
    'patch',
    '/api/v1/tests/{testId}',
    'updateTest',
    'Change name, status, suite or tags',
    'tests',
    { params: 'testId', body: L.UpdateTestSchema, ok: L.TestSummarySchema },
  );
  route(
    'delete',
    '/api/v1/tests/{testId}',
    'deleteTest',
    'Delete a test with its versions and run history',
    'tests',
    { params: 'testId', status: 204 },
  );
  route(
    'post',
    '/api/v1/projects/sample',
    'createSampleProject',
    'Add the demo project: a practice site, a sign-in step group and two small tests',
    'projects',
    { ok: L.ProjectSchema, status: 201 },
  );
  route(
    'post',
    '/api/v1/tests/{testId}/review',
    'approveTest',
    'Mark a test made by Claude as reviewed by a person',
    'tests',
    { params: 'testId', ok: L.TestSummarySchema },
  );
  route('post', '/api/v1/tests/{testId}/archive', 'archiveTest', 'Archive a test', 'tests', {
    params: 'testId',
    ok: L.TestSummarySchema,
  });
  route(
    'post',
    '/api/v1/tests/{testId}/unarchive',
    'unarchiveTest',
    'Bring an archived test back',
    'tests',
    { params: 'testId', ok: L.TestSummarySchema },
  );
  route(
    'get',
    '/api/v1/tests/{testId}/versions',
    'listTestVersions',
    'History of a test',
    'tests',
    { params: 'testId', ok: L.TestVersionListSchema },
  );
  route(
    'post',
    '/api/v1/tests/{testId}/versions',
    'saveTestVersion',
    'Save the steps as a new version',
    'tests',
    { params: 'testId', body: L.SaveVersionSchema, ok: L.SaveVersionResultSchema, status: 201 },
  );
  route(
    'get',
    '/api/v1/tests/{testId}/versions/{version}',
    'getTestVersion',
    'One saved version with its steps',
    'tests',
    { params: ['testId', 'version'], ok: L.TestVersionWithDefinitionSchema },
  );
  route(
    'post',
    '/api/v1/tests/{testId}/versions/{version}/restore',
    'restoreTestVersion',
    'Make an older version the newest one',
    'tests',
    { params: ['testId', 'version'], ok: L.SaveVersionResultSchema, status: 201 },
  );

  // ---- pages and elements (page objects) ----
  route(
    'get',
    '/api/v1/projects/{projectId}/pages',
    'listPages',
    'Pages and shared components of a project',
    'pages',
    { params: 'projectId', query: L.PageListQuerySchema, ok: L.PageListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/pages',
    'createPage',
    'Add a page or shared component',
    'pages',
    { params: 'projectId', body: L.CreatePageSchema, ok: L.PageDetailSchema, status: 201 },
  );
  route('get', '/api/v1/pages/{pageId}', 'getPage', 'A page with its elements', 'pages', {
    params: 'pageId',
    ok: L.PageDetailSchema,
  });
  route('patch', '/api/v1/pages/{pageId}', 'updatePage', 'Rename or edit a page', 'pages', {
    params: 'pageId',
    body: L.UpdatePageSchema,
    ok: L.PageSummarySchema,
  });
  route(
    'post',
    '/api/v1/pages/{pageId}/archive',
    'archivePage',
    'Archive a page (nothing that uses it breaks)',
    'pages',
    { params: 'pageId', ok: L.PageSummarySchema },
  );
  route(
    'post',
    '/api/v1/pages/{pageId}/unarchive',
    'unarchivePage',
    'Bring an archived page back',
    'pages',
    { params: 'pageId', ok: L.PageSummarySchema },
  );
  route(
    'get',
    '/api/v1/projects/{projectId}/elements',
    'listElements',
    'Every element of a project with its page and how often it is used',
    'pages',
    { params: 'projectId', query: L.ElementListQuerySchema, ok: L.ElementListSchema },
  );
  route(
    'get',
    '/api/v1/elements/{elementId}/usage',
    'getElementUsage',
    'Tests and step groups that use an element (latest versions)',
    'pages',
    { params: 'elementId', ok: L.ElementUsageSchema },
  );
  route(
    'post',
    '/api/v1/pages/{pageId}/elements',
    'createElement',
    'Add an element to a page (saved as version 1)',
    'pages',
    { params: 'pageId', body: L.CreateElementSchema, ok: L.ElementDetailSchema, status: 201 },
  );
  route(
    'get',
    '/api/v1/elements/{elementId}',
    'getElement',
    'An element with its current locators',
    'pages',
    { params: 'elementId', ok: L.ElementDetailSchema },
  );
  route('patch', '/api/v1/elements/{elementId}', 'updateElement', 'Rename an element', 'pages', {
    params: 'elementId',
    body: L.UpdateElementSchema,
    ok: L.ElementSummarySchema,
  });
  route(
    'delete',
    '/api/v1/elements/{elementId}',
    'deleteElement',
    'Delete an element for good (tests that still use it fail until they point at another)',
    'pages',
    { params: 'elementId', status: 204 },
  );
  route(
    'post',
    '/api/v1/elements/{elementId}/archive',
    'archiveElement',
    'Archive an element',
    'pages',
    { params: 'elementId', ok: L.ElementSummarySchema },
  );
  route(
    'post',
    '/api/v1/elements/{elementId}/unarchive',
    'unarchiveElement',
    'Bring an archived element back',
    'pages',
    { params: 'elementId', ok: L.ElementSummarySchema },
  );
  route(
    'get',
    '/api/v1/elements/{elementId}/versions',
    'listElementVersions',
    'History of an element',
    'pages',
    { params: 'elementId', ok: L.TestVersionListSchema },
  );
  route(
    'post',
    '/api/v1/elements/{elementId}/versions',
    'saveElementVersion',
    'Save new locators for an element',
    'pages',
    {
      params: 'elementId',
      body: L.SaveElementVersionSchema,
      ok: L.SaveElementVersionResultSchema,
      status: 201,
    },
  );
  route(
    'get',
    '/api/v1/elements/{elementId}/versions/{version}',
    'getElementVersion',
    'One version of an element',
    'pages',
    { params: ['elementId', 'version'], ok: L.ElementVersionWithTargetSchema },
  );
  route(
    'post',
    '/api/v1/elements/{elementId}/versions/{version}/restore',
    'restoreElementVersion',
    'Make an older version of an element the newest one',
    'pages',
    {
      params: ['elementId', 'version'],
      ok: L.SaveElementVersionResultSchema,
      status: 201,
    },
  );

  // ---- custom steps and checks ----
  route(
    'get',
    '/api/v1/projects/{projectId}/custom-items',
    'listCustomItems',
    'Custom steps and checks of a project',
    'custom-items',
    { params: 'projectId', query: L.CustomItemListQuerySchema, ok: L.CustomItemListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/custom-items',
    'createCustomItem',
    'Create a custom step or check as a draft (Owners and Admins only)',
    'custom-items',
    {
      params: 'projectId',
      body: L.CreateCustomItemSchema,
      ok: L.CustomItemDetailSchema,
      status: 201,
    },
  );
  route(
    'get',
    '/api/v1/custom-items/{itemId}',
    'getCustomItem',
    'A custom step or check with all its versions',
    'custom-items',
    { params: 'itemId', ok: L.CustomItemDetailSchema },
  );
  route(
    'patch',
    '/api/v1/custom-items/{itemId}',
    'updateCustomItem',
    'Rename a custom step or check',
    'custom-items',
    { params: 'itemId', body: L.UpdateCustomItemSchema, ok: L.CustomItemSummarySchema },
  );
  route(
    'delete',
    '/api/v1/custom-items/{itemId}',
    'deleteCustomItem',
    'Delete a custom step or check for good (refused while a test or step group uses it)',
    'custom-items',
    { params: 'itemId', status: 204 },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/custom-items/try',
    'tryNewCustomItem',
    'Run code that is not saved yet on a page. A good run returns a proof so Add can create it.',
    'custom-items',
    { params: 'projectId', body: L.TryNewCustomSchema, ok: L.TryNewCustomResultSchema },
  );
  route(
    'post',
    '/api/v1/custom-items/{itemId}/versions',
    'saveCustomVersion',
    'Save the code as the draft (checked for syntax and banned names; failures stay as a draft)',
    'custom-items',
    {
      params: 'itemId',
      body: L.SaveCustomVersionSchema,
      ok: L.CustomVersionSchema,
      status: 201,
    },
  );
  route(
    'post',
    '/api/v1/custom-items/{itemId}/versions/{version}/try',
    'tryCustomVersion',
    'Run a draft once in the worker sandbox on a page. A good run unlocks publishing.',
    'custom-items',
    {
      params: ['itemId', 'version'],
      body: L.TryCustomSchema,
      ok: L.TryCustomResultSchema,
    },
  );
  route(
    'post',
    '/api/v1/custom-items/{itemId}/versions/{version}/publish',
    'publishCustomVersion',
    'Publish a draft that checked clean and ran well, so tests can use it',
    'custom-items',
    { params: ['itemId', 'version'], body: L.PublishCustomSchema, ok: L.CustomItemDetailSchema },
  );

  // ---- step groups ----
  route(
    'get',
    '/api/v1/projects/{projectId}/step-groups',
    'listStepGroups',
    'Reusable step groups of a project',
    'step-groups',
    { params: 'projectId', query: L.StepGroupListQuerySchema, ok: L.StepGroupListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/step-groups',
    'createStepGroup',
    'Create a step group (saved as version 1)',
    'step-groups',
    {
      params: 'projectId',
      body: L.CreateStepGroupSchema,
      ok: L.StepGroupDetailSchema,
      status: 201,
    },
  );
  route(
    'get',
    '/api/v1/step-groups/{stepGroupId}',
    'getStepGroup',
    'A step group with its current steps',
    'step-groups',
    { params: 'stepGroupId', ok: L.StepGroupDetailSchema },
  );
  route(
    'patch',
    '/api/v1/step-groups/{stepGroupId}',
    'updateStepGroup',
    'Rename a step group',
    'step-groups',
    { params: 'stepGroupId', body: L.UpdateStepGroupSchema, ok: L.StepGroupSummarySchema },
  );
  route(
    'delete',
    '/api/v1/step-groups/{stepGroupId}',
    'deleteStepGroup',
    'Delete a test step group (refused while a test or group still uses it)',
    'step-groups',
    { params: 'stepGroupId', status: 204 },
  );
  route(
    'post',
    '/api/v1/step-groups/{stepGroupId}/archive',
    'archiveStepGroup',
    'Archive a step group (tests that use it keep working)',
    'step-groups',
    { params: 'stepGroupId', ok: L.StepGroupSummarySchema },
  );
  route(
    'post',
    '/api/v1/step-groups/{stepGroupId}/unarchive',
    'unarchiveStepGroup',
    'Bring an archived step group back',
    'step-groups',
    { params: 'stepGroupId', ok: L.StepGroupSummarySchema },
  );
  route(
    'get',
    '/api/v1/step-groups/{stepGroupId}/versions',
    'listStepGroupVersions',
    'History of a step group',
    'step-groups',
    { params: 'stepGroupId', ok: L.TestVersionListSchema },
  );
  route(
    'post',
    '/api/v1/step-groups/{stepGroupId}/versions',
    'saveStepGroupVersion',
    'Save the steps as a new version',
    'step-groups',
    {
      params: 'stepGroupId',
      body: L.SaveStepGroupVersionSchema,
      ok: L.SaveVersionResultSchema,
      status: 201,
    },
  );
  route(
    'get',
    '/api/v1/step-groups/{stepGroupId}/versions/{version}',
    'getStepGroupVersion',
    'One saved version with its steps',
    'step-groups',
    { params: ['stepGroupId', 'version'], ok: L.StepGroupVersionWithDefinitionSchema },
  );
  route(
    'post',
    '/api/v1/step-groups/{stepGroupId}/versions/{version}/restore',
    'restoreStepGroupVersion',
    'Make an older version the newest one',
    'step-groups',
    { params: ['stepGroupId', 'version'], ok: L.SaveVersionResultSchema, status: 201 },
  );

  // ---- data tables ----
  route(
    'get',
    '/api/v1/projects/{projectId}/data-tables',
    'listDataTables',
    'Data tables that drive data-driven tests',
    'data-tables',
    { params: 'projectId', ok: L.DataTableListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/data-tables',
    'createDataTable',
    'Create a data table',
    'data-tables',
    {
      params: 'projectId',
      body: L.CreateDataTableSchema,
      ok: L.DataTableDetailSchema,
      status: 201,
    },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/data-tables/import',
    'importDataTable',
    'Create a data table from a CSV, Excel (.xlsx) or JSON file (read once, stored in the table)',
    'data-tables',
    {
      params: 'projectId',
      body: L.ImportDataTableSchema,
      ok: L.ImportDataTableResultSchema,
      status: 201,
    },
  );
  route(
    'get',
    '/api/v1/data-tables/{dataTableId}',
    'getDataTable',
    'A data table with all its rows',
    'data-tables',
    { params: 'dataTableId', ok: L.DataTableDetailSchema },
  );
  route(
    'patch',
    '/api/v1/data-tables/{dataTableId}',
    'updateDataTable',
    'Change a data table',
    'data-tables',
    { params: 'dataTableId', body: L.UpdateDataTableSchema, ok: L.DataTableDetailSchema },
  );
  route(
    'delete',
    '/api/v1/data-tables/{dataTableId}',
    'deleteDataTable',
    'Delete a data table. A table that tests use is refused (409) unless force is true',
    'data-tables',
    { params: 'dataTableId', query: L.DeleteDataTableQuerySchema, status: 204 },
  );

  // ---- export ----
  const zipDownload = (path: string, operationId: string, summary: string, param: string) =>
    registry.registerPath({
      method: 'post',
      path,
      operationId,
      summary,
      tags: ['export'],
      request: {
        params: idParam(param),
        body: {
          required: true,
          content: { 'application/json': { schema: L.ExportRequestSchema } },
        },
      },
      responses: {
        200: {
          description: 'A zip file with a Playwright TypeScript project that runs without FlowTest',
          content: { 'application/zip': { schema: z.string().openapi({ format: 'binary' }) } },
        },
        ...errors,
      },
    });
  zipDownload(
    '/api/v1/tests/{testId}/export',
    'exportTest',
    'Download one test as a Playwright project',
    'testId',
  );
  route(
    'post',
    '/api/v1/tests/{testId}/export/preview',
    'previewTestExport',
    'The files of a test export, for the read-only code view',
    'export',
    { params: 'testId', body: L.ExportRequestSchema, ok: L.ExportPreviewSchema },
  );
  zipDownload(
    '/api/v1/suites/{suiteId}/export',
    'exportSuite',
    'Download every test in a suite (and its sub-suites) as a Playwright project',
    'suiteId',
  );
  route(
    'post',
    '/api/v1/suites/{suiteId}/export/preview',
    'previewSuiteExport',
    'The files of a suite export, for the read-only code view',
    'export',
    { params: 'suiteId', body: L.ExportRequestSchema, ok: L.ExportPreviewSchema },
  );
  route(
    'get',
    '/api/v1/dashboard',
    'getDashboard',
    'Project cards and recent changes',
    'overview',
    {
      ok: O.DashboardSchema,
    },
  );
  route(
    'post',
    '/api/v1/dashboard/attention/dismiss',
    'dismissAttention',
    'Hide a failed test, or all of them, from the dashboard list until it fails again',
    'overview',
    { body: O.DismissAttentionSchema, ok: O.DismissAttentionResultSchema },
  );
  route(
    'get',
    '/api/v1/search',
    'search',
    'Find projects, tests and step groups by name',
    'overview',
    {
      query: O.SearchQuerySchema,
      ok: O.SearchResultSchema,
    },
  );
  route(
    'get',
    '/api/v1/admin/health',
    'getSystemHealth',
    'System health (Admins and Owners)',
    'admin',
    { ok: O.SystemHealthSchema },
  );
  route(
    'get',
    '/api/v1/admin/run-settings',
    'getRunSettings',
    'How many tests run at the same time (Admins and Owners)',
    'admin',
    { ok: O.RunSettingsSchema },
  );
  route(
    'put',
    '/api/v1/admin/run-settings',
    'updateRunSettings',
    'Change how many tests run at the same time (Admins and Owners)',
    'admin',
    { body: O.UpdateRunSettingsSchema, ok: O.RunSettingsSchema },
  );
  route(
    'get',
    '/api/v1/admin/bundle',
    'exportBundle',
    'Download the organization content as a bundle (no secret values)',
    'admin',
    { ok: O.BundleSchema },
  );
  route(
    'post',
    '/api/v1/admin/bundle',
    'importBundle',
    'Add the projects of a bundle to this organization',
    'admin',
    { body: O.BundleSchema, ok: O.ImportResultSchema, status: 201 },
  );
  registry.register('ErrorResponse', ErrorResponseSchema);
  route(
    'get',
    '/api/v1/projects/{projectId}/healed-locators',
    'listHealedLocators',
    'Locators that no longer matched in recent runs and what was used instead',
    'runs',
    { params: 'projectId', ok: U.HealedLocatorListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/healed-locators/apply',
    'applyHealedLocator',
    'Use a healed locator first from now on (saves a new version)',
    'runs',
    { params: 'projectId', body: U.ApplyHealedLocatorSchema, ok: U.ApplyHealedLocatorResultSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/api-requests/send',
    'sendApiRequest',
    'Try one API request step with the environment and variables of the project. Nothing is saved.',
    'runs',
    { params: 'projectId', body: U.SendApiRequestSchema, ok: U.SendApiResultSchema },
  );
  route(
    'get',
    '/api/v1/dashboard/layout',
    'getDashboardLayout',
    'The dashboard widgets for this person',
    'overview',
    {
      ok: DB.DashboardLayoutSchema,
    },
  );
  route(
    'put',
    '/api/v1/dashboard/layout',
    'saveDashboardLayout',
    "Save this person's own dashboard",
    'overview',
    {
      body: DB.SaveLayoutSchema,
      ok: DB.DashboardLayoutSchema,
    },
  );
  route(
    'delete',
    '/api/v1/dashboard/layout',
    'resetDashboardLayout',
    "Go back to the organization's dashboard",
    'overview',
    {
      ok: DB.DashboardLayoutSchema,
    },
  );
  route(
    'put',
    '/api/v1/dashboard/layout/default',
    'saveDefaultDashboardLayout',
    'Set the dashboard everyone sees until they change their own (Owner or Admin)',
    'overview',
    { body: DB.SaveLayoutSchema, ok: DB.DashboardLayoutSchema },
  );
  route(
    'get',
    '/api/v1/dashboard/widgets/{widgetId}',
    'getDashboardWidget',
    'The data for one dashboard widget, filtered by project, environment and days',
    'overview',
    { params: 'widgetId', query: DB.WidgetQuerySchema, ok: DB.WidgetDataSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/openapi/preview',
    'previewOpenApi',
    'Read an OpenAPI or Swagger description and list its operations. Nothing is saved.',
    'tests',
    { params: 'projectId', body: OA.PreviewOpenApiSchema, ok: OA.OpenApiPreviewSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/openapi/import',
    'importOpenApi',
    'Create or update a suite with a starter API test for each operation. Edited tests are kept.',
    'tests',
    { params: 'projectId', body: OA.ImportOpenApiSchema, ok: OA.OpenApiResultSchema },
  );
  route(
    'get',
    '/api/v1/api-tests',
    'listApiTests',
    'Active tests of every API project in the workspace, for a step that runs an API test first',
    'tests',
    { ok: OA.ApiTestChoiceListSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/postman/import',
    'importPostman',
    'Turn a Postman collection into suites (one per folder) with an API test for each request.',
    'tests',
    { params: 'projectId', body: OA.ImportPostmanSchema, ok: OA.ImportCollectionResultSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/curl/import',
    'importCurl',
    'Turn one cURL command into an API test.',
    'tests',
    { params: 'projectId', body: OA.ImportCurlSchema, ok: OA.ImportCollectionResultSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/playwright/preview',
    'previewPlaywright',
    'Read plain Playwright test files as text and show the steps each test becomes. Nothing is saved or run.',
    'tests',
    { params: 'projectId', body: PW.PreviewPlaywrightSchema, ok: PW.PlaywrightPreviewSchema },
  );
  route(
    'post',
    '/api/v1/projects/{projectId}/playwright/import',
    'importPlaywright',
    'Make tests from plain Playwright test files. Lines without a matching step are marked by a note.',
    'tests',
    { params: 'projectId', body: PW.ImportPlaywrightSchema, ok: PW.PlaywrightResultSchema },
  );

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
