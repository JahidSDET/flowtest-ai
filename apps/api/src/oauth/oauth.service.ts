import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PrismaClient } from '@flowtest/db';
import { TOKEN_SCOPES, type TokenScope } from '@flowtest/contracts';
import type * as C from '@flowtest/contracts';
import type { z } from 'zod';
import { AccessService } from '../accounts/access.service.js';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA } from '../common/tokens.js';
import type { Env } from '../config.js';
import {
  checkRedirectUri,
  parseScopes,
  pkceMatches,
  randomToken,
  redirectHost,
  redirectMatches,
  safeEqual,
  sha256,
  validChallenge,
  withParams,
} from './oauth-core.js';

/** An OAuth protocol error (RFC 6749 section 5.2), answered as `{ error, error_description }`. */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

const REQUEST_MINUTES = 10;
const CODE_MINUTES = 5;
const REFRESH_DAYS = 30;
const MAX_REDIRECTS = 10;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type Form = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * OAuth 2.1 authorization server for apps such as Claude, following the MCP authorization spec:
 * metadata (RFC 8414, RFC 9728), dynamic registration (RFC 7591), authorization code with PKCE S256 only,
 * rotating refresh tokens with reuse detection, revocation (RFC 7009) and resource indicators (RFC 8707).
 *
 * Access tokens are ordinary FlowTest API tokens (`ft_...`) with an expiry and a link to the grant, so the
 * REST API applies the same scopes, project limit, role, rate limits and audit as for any token.
 * Every secret (code, access token, refresh token, client secret) is stored only as a SHA-256 hash.
 */
@Injectable()
export class OAuthService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- addresses and metadata ----
  get issuer(): string {
    return new URL(this.env.APP_URL).origin;
  }
  get resource(): string {
    return `${this.issuer}/api/v1/mcp`;
  }
  get resourceMetadataUrl(): string {
    return `${this.issuer}/.well-known/oauth-protected-resource/api/v1/mcp`;
  }

  protectedResourceMetadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      scopes_supported: [...TOKEN_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'FlowTest Genius',
      resource_documentation: `${this.issuer}/settings#sec-claude`,
    };
  }

  authorizationServerMetadata() {
    const base = `${this.issuer}/api/v1/oauth`;
    return {
      issuer: this.issuer,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      revocation_endpoint: `${base}/revoke`,
      ...(this.env.OAUTH_REGISTRATION === 'open' && { registration_endpoint: `${base}/register` }),
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: [
        'none',
        'client_secret_post',
        'client_secret_basic',
      ],
      scopes_supported: [...TOKEN_SCOPES],
      service_documentation: `${this.issuer}/settings#sec-claude`,
    };
  }

  private consentUrl(params: Record<string, string>): string {
    return withParams(`${this.issuer}/oauth/consent`, params);
  }

  private known(uri: string): boolean {
    const host = redirectHost(uri).toLowerCase();
    return this.env.OAUTH_KNOWN_HOSTS.some((k) => host === k || host.endsWith(`.${k}`));
  }

  // ---- dynamic client registration (RFC 7591) ----
  async register(body: Form) {
    if (this.env.OAUTH_REGISTRATION !== 'open')
      throw new OAuthError(
        'access_denied',
        'This FlowTest Genius install does not let new apps register. Ask the administrator to set OAUTH_REGISTRATION=open.',
        403,
      );
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.some((u) => typeof u !== 'string'))
      throw new OAuthError(
        'invalid_redirect_uri',
        'Send redirect_uris: a list of return addresses.',
      );
    if (uris.length > MAX_REDIRECTS)
      throw new OAuthError(
        'invalid_redirect_uri',
        `Register at most ${MAX_REDIRECTS} return addresses.`,
      );
    for (const u of uris as string[]) {
      const problem = checkRedirectUri(u, { allowHosts: this.env.OAUTH_REDIRECT_HOSTS });
      if (problem) throw new OAuthError('invalid_redirect_uri', problem);
    }
    const method = str(body.token_endpoint_auth_method) ?? 'none';
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method))
      throw new OAuthError(
        'invalid_client_metadata',
        'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.',
      );
    const grants = body.grant_types ?? ['authorization_code', 'refresh_token'];
    if (
      !Array.isArray(grants) ||
      grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token')
    )
      throw new OAuthError(
        'invalid_client_metadata',
        'Only the authorization_code and refresh_token grant types are supported.',
      );
    const responses = body.response_types ?? ['code'];
    if (!Array.isArray(responses) || responses.some((r) => r !== 'code'))
      throw new OAuthError(
        'invalid_client_metadata',
        'Only the "code" response type is supported.',
      );
    const name = (str(body.client_name) ?? 'Unnamed app').trim().slice(0, 80) || 'Unnamed app';
    let clientUri = str(body.client_uri) ?? null;
    if (clientUri && !/^https:\/\/[^\s]+$/.test(clientUri)) clientUri = null;
    if (clientUri) clientUri = clientUri.slice(0, 300);

    await this.cleanUp();
    const clientId = randomToken('ftapp_', 18);
    const secret = method === 'none' ? undefined : randomToken('ftcs_');
    const row = await this.prisma.oAuthClient.create({
      data: {
        clientId,
        clientSecretHash: secret ? sha256(secret) : null,
        authMethod: method,
        name,
        clientUri,
        redirectUris: [...new Set(uris as string[])],
      },
    });
    await this.audit.record({
      action: 'oauth.client_registered',
      resourceType: 'oauth_client',
      resourceId: row.id,
      metadata: { name, hosts: row.redirectUris.map(redirectHost).join(',').slice(0, 300) },
    });
    return {
      client_id: clientId,
      client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
      client_name: name,
      ...(clientUri && { client_uri: clientUri }),
      redirect_uris: row.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: method,
      ...(secret && { client_secret: secret, client_secret_expires_at: 0 }),
    };
  }

  /** Removes finished sign-in attempts and apps that registered but were never approved within a week. */
  private async cleanUp(): Promise<void> {
    const now = Date.now();
    await this.prisma.oAuthRequest.deleteMany({
      where: { expiresAt: { lt: new Date(now - DAY) } },
    });
    await this.prisma.oAuthClient.deleteMany({
      where: { createdAt: { lt: new Date(now - 7 * DAY) }, grants: { none: {} } },
    });
  }

  // ---- authorization endpoint ----
  /**
   * Checks an authorization request and answers where to send the browser: the consent screen, the app with
   * an error, or FlowTest's own error screen when the app or return address cannot be trusted (an error is
   * never sent to an unchecked address).
   */
  async authorize(q: Form): Promise<string> {
    const client = str(q.client_id)
      ? await this.prisma.oAuthClient.findUnique({ where: { clientId: str(q.client_id) } })
      : null;
    if (!client) return this.consentUrl({ error: 'unknown_app' });
    const asked = str(q.redirect_uri);
    const redirect =
      asked ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirect || !redirectMatches(client.redirectUris, redirect))
      return this.consentUrl({ error: 'bad_redirect' });
    if (checkRedirectUri(redirect, { allowHosts: this.env.OAUTH_REDIRECT_HOSTS }))
      return this.consentUrl({ error: 'bad_redirect' });

    const state = str(q.state);
    const fail = (error: string, description: string) =>
      withParams(redirect, {
        error,
        error_description: description,
        state,
        iss: this.issuer,
      });
    if (state && state.length > 1000) return fail('invalid_request', 'state is too long.');
    if (str(q.response_type) !== 'code')
      return fail('unsupported_response_type', 'Only response_type=code is supported.');
    const challenge = str(q.code_challenge);
    if (!challenge || str(q.code_challenge_method) !== 'S256' || !validChallenge(challenge))
      return fail(
        'invalid_request',
        'PKCE is required: send code_challenge with code_challenge_method=S256.',
      );
    const scopes = parseScopes(str(q.scope));
    if (!scopes) return fail('invalid_scope', `Allowed scopes: ${TOKEN_SCOPES.join(', ')}.`);
    const resource = str(q.resource);
    if (resource && !this.resourceOk(resource))
      return fail('invalid_target', `This server only issues tokens for ${this.resource}.`);

    const id = randomToken('', 24);
    await this.prisma.oAuthRequest.create({
      data: {
        id,
        clientId: client.id,
        redirectUri: redirect,
        state: state ?? null,
        codeChallenge: challenge,
        scopes,
        resource: resource ?? null,
        expiresAt: new Date(Date.now() + REQUEST_MINUTES * MINUTE),
      },
    });
    return this.consentUrl({ request: id });
  }

  /** A token may be asked for the connector address or the whole site (RFC 8707), and nothing else. */
  private resourceOk(resource: string): boolean {
    const norm = resource.replace(/\/+$/, '');
    return norm === this.resource || norm === this.issuer;
  }

  // ---- consent screen ----
  private async openRequest(requestId: string) {
    const req = await this.prisma.oAuthRequest.findUnique({
      where: { id: requestId },
      include: { client: true },
    });
    if (!req || req.expiresAt < new Date())
      throw new NotFoundException(
        'This sign-in request has ended. Go back to the app and connect again.',
      );
    if (req.decidedAt)
      throw new UnprocessableEntityException(
        'This sign-in request was already answered. Go back to the app and connect again if needed.',
      );
    return req;
  }

  private noToken(user: { token?: unknown }) {
    if (user.token)
      throw new ForbiddenException(
        'Apps can only be approved by a signed-in person, not with an API token.',
      );
  }

  async consent(user: { id: string; token?: unknown }, requestId: string) {
    this.noToken(user);
    const req = await this.openRequest(requestId);
    const m = await this.access.organizationOf(user.id);
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: m.organizationId },
      select: { id: true, name: true },
    });
    const projects = await this.prisma.project.findMany({
      where: { organizationId: org.id, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return {
      requestId: req.id,
      client: {
        name: req.client.name,
        clientUri: req.client.clientUri,
        redirectHost: redirectHost(req.redirectUri),
        known: this.known(req.redirectUri),
      },
      scopes: req.scopes as TokenScope[],
      organization: org,
      role: m.role,
      projects,
      grantDays: this.env.OAUTH_GRANT_DAYS,
      expiresAt: req.expiresAt.toISOString(),
    };
  }

  async decide(
    user: { id: string; token?: unknown },
    requestId: string,
    input: z.output<typeof C.OAuthDecisionSchema>,
  ): Promise<{ redirectTo: string }> {
    this.noToken(user);
    const req = await this.openRequest(requestId);
    const m = await this.access.organizationOf(user.id);
    const back = (params: Record<string, string | undefined>) =>
      withParams(req.redirectUri, { ...params, state: req.state ?? undefined, iss: this.issuer });

    if (!input.approve) {
      await this.markDecided(req.id, user.id, {});
      await this.audit.record({
        action: 'oauth.denied',
        organizationId: m.organizationId,
        actorUserId: user.id,
        resourceType: 'oauth_client',
        resourceId: req.clientId,
        metadata: { app: req.client.name },
      });
      return {
        redirectTo: back({ error: 'access_denied', error_description: 'The person said no.' }),
      };
    }
    const scopes = [...new Set(input.scopes)];
    if (scopes.length === 0)
      throw new UnprocessableEntityException(
        'Choose at least one thing the app may do, or choose Deny.',
      );
    if (scopes.some((s) => !req.scopes.includes(s)))
      throw new UnprocessableEntityException('You can only allow what the app asked for.');
    const projectIds = [...new Set(input.projectIds)];
    if (projectIds.length > 0) {
      const found = await this.prisma.project.count({
        where: { id: { in: projectIds }, organizationId: m.organizationId },
      });
      if (found !== projectIds.length)
        throw new UnprocessableEntityException('One of the chosen projects was not found.');
    }
    const code = randomToken('ftc_');
    await this.markDecided(req.id, user.id, {
      scopes,
      projectIds,
      organizationId: m.organizationId,
      codeHash: sha256(code),
      codeExpiresAt: new Date(Date.now() + CODE_MINUTES * MINUTE),
    });
    await this.audit.record({
      action: 'oauth.approved',
      organizationId: m.organizationId,
      actorUserId: user.id,
      resourceType: 'oauth_client',
      resourceId: req.clientId,
      metadata: {
        app: req.client.name,
        host: redirectHost(req.redirectUri),
        scopes: scopes.join(','),
        projects: projectIds.length,
      },
    });
    return { redirectTo: back({ code }) };
  }

  /** Answers a request once: a second click or a replayed form finds it already decided. */
  private async markDecided(id: string, userId: string, data: Record<string, unknown>) {
    const done = await this.prisma.oAuthRequest.updateMany({
      where: { id, decidedAt: null },
      data: { ...data, decidedAt: new Date(), decidedById: userId },
    });
    if (done.count !== 1)
      throw new UnprocessableEntityException('This sign-in request was already answered.');
  }

  // ---- token endpoint ----
  /** Client authentication: public apps send only client_id; apps with a secret must send it. */
  private async authenticateClient(form: Form, authorization: string | undefined) {
    let id = str(form.client_id);
    let secret = str(form.client_secret);
    let viaBasic = false;
    const basic = /^Basic ([A-Za-z0-9+/=]+)$/.exec(authorization ?? '')?.[1];
    if (basic) {
      const decoded = Buffer.from(basic, 'base64').toString('utf8');
      const i = decoded.indexOf(':');
      if (i > 0) {
        id = decodeURIComponent(decoded.slice(0, i));
        secret = decodeURIComponent(decoded.slice(i + 1));
        viaBasic = true;
      }
    }
    const client = id
      ? await this.prisma.oAuthClient.findUnique({ where: { clientId: id } })
      : null;
    if (!client)
      throw new OAuthError('invalid_client', 'Unknown client_id. Register the app again.', 401);
    if (client.authMethod !== 'none') {
      const expected = client.authMethod === 'client_secret_basic' ? viaBasic : !viaBasic;
      if (
        !secret ||
        !client.clientSecretHash ||
        !expected ||
        !safeEqual(sha256(secret), client.clientSecretHash)
      )
        throw new OAuthError('invalid_client', 'The client secret is wrong or missing.', 401);
    }
    return client;
  }

  async token(form: Form, authorization: string | undefined) {
    const client = await this.authenticateClient(form, authorization);
    const grantType = str(form.grant_type);
    if (grantType === 'authorization_code') return this.exchangeCode(client, form);
    if (grantType === 'refresh_token') return this.refresh(client, form);
    throw new OAuthError(
      'unsupported_grant_type',
      'grant_type must be authorization_code or refresh_token.',
    );
  }

  private async exchangeCode(client: { id: string; name: string }, form: Form) {
    const code = str(form.code);
    const verifier = str(form.code_verifier);
    if (!code || !verifier) throw new OAuthError('invalid_request', 'Send code and code_verifier.');
    const req = await this.prisma.oAuthRequest.findUnique({ where: { codeHash: sha256(code) } });
    const bad = () =>
      new OAuthError('invalid_grant', 'The sign-in code is not valid. Connect again.');
    if (!req || req.clientId !== client.id || !req.organizationId || !req.decidedById) throw bad();
    if (req.codeUsedAt) {
      // A code used twice was copied: end whatever the first use created (RFC 6749 section 4.1.2).
      if (req.grantId) await this.endGrant(req.grantId, 'code_reused', null);
      throw bad();
    }
    if (!req.codeExpiresAt || req.codeExpiresAt < new Date()) throw bad();
    if (str(form.redirect_uri) !== req.redirectUri)
      throw new OAuthError('invalid_grant', 'redirect_uri must match the one used to sign in.');
    if (!pkceMatches(verifier, req.codeChallenge))
      throw new OAuthError('invalid_grant', 'The PKCE code_verifier does not match.');
    const resource = str(form.resource);
    if (resource && !this.resourceOk(resource))
      throw new OAuthError(
        'invalid_target',
        `This server only issues tokens for ${this.resource}.`,
      );

    const used = await this.prisma.oAuthRequest.updateMany({
      where: { id: req.id, codeUsedAt: null },
      data: { codeUsedAt: new Date() },
    });
    if (used.count !== 1) throw bad();
    const grant = await this.prisma.oAuthGrant.create({
      data: {
        clientId: client.id,
        userId: req.decidedById,
        organizationId: req.organizationId,
        scopes: req.scopes,
        projectIds: req.projectIds,
        expiresAt: new Date(Date.now() + this.env.OAUTH_GRANT_DAYS * DAY),
      },
    });
    await this.prisma.oAuthRequest.update({ where: { id: req.id }, data: { grantId: grant.id } });
    await this.prisma.oAuthClient.update({
      where: { id: client.id },
      data: { lastUsedAt: new Date() },
    });
    return this.issue(grant, client.name, grant.scopes);
  }

  private async refresh(client: { id: string; name: string }, form: Form) {
    const raw = str(form.refresh_token);
    if (!raw) throw new OAuthError('invalid_request', 'Send refresh_token.');
    const row = await this.prisma.oAuthRefreshToken.findUnique({
      where: { tokenHash: sha256(raw) },
      include: { grant: true },
    });
    const bad = () =>
      new OAuthError(
        'invalid_grant',
        'This connection has ended. Connect the app to FlowTest Genius again.',
      );
    if (!row || row.grant.clientId !== client.id) throw bad();
    if (row.usedAt) {
      // A spent refresh token came back: someone copied it. End the connection for both copies.
      await this.endGrant(row.grantId, 'refresh_reused', null);
      throw bad();
    }
    const now = new Date();
    if (row.expiresAt < now || row.grant.revokedAt || row.grant.expiresAt < now) throw bad();
    let scopes = row.grant.scopes;
    const asked = str(form.scope);
    if (asked) {
      const parsed = parseScopes(asked);
      if (!parsed || parsed.some((s) => !row.grant.scopes.includes(s)))
        throw new OAuthError(
          'invalid_scope',
          'A refresh can only ask for the same or fewer scopes.',
        );
      scopes = parsed;
    }
    const spent = await this.prisma.oAuthRefreshToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (spent.count !== 1) {
      await this.endGrant(row.grantId, 'refresh_reused', null);
      throw bad();
    }
    return this.issue(row.grant, client.name, scopes);
  }

  /** A new access token (an `ft_` API token that expires) and a new refresh token. */
  private async issue(
    grant: {
      id: string;
      userId: string;
      organizationId: string;
      projectIds: string[];
      expiresAt: Date;
    },
    appName: string,
    scopes: string[],
  ) {
    const now = Date.now();
    const accessExpires = new Date(
      Math.min(now + this.env.OAUTH_ACCESS_MINUTES * MINUTE, grant.expiresAt.getTime()),
    );
    const refreshExpires = new Date(Math.min(now + REFRESH_DAYS * DAY, grant.expiresAt.getTime()));
    const access = randomToken('ft_oa_');
    const refresh = randomToken('ftr_');
    await this.prisma.$transaction([
      // Keep the table small: an app only ever needs its newest access tokens.
      this.prisma.apiToken.deleteMany({
        where: { oauthGrantId: grant.id, expiresAt: { lt: new Date(now) } },
      }),
      this.prisma.oAuthRefreshToken.deleteMany({
        where: { grantId: grant.id, usedAt: { lt: new Date(now - DAY) } },
      }),
      this.prisma.apiToken.create({
        data: {
          organizationId: grant.organizationId,
          name: `${appName} (connected app)`.slice(0, 80),
          prefix: access.slice(0, 9),
          tokenHash: sha256(access),
          scopes,
          projectIds: grant.projectIds,
          createdById: grant.userId,
          oauthGrantId: grant.id,
          expiresAt: accessExpires,
        },
      }),
      this.prisma.oAuthRefreshToken.create({
        data: { grantId: grant.id, tokenHash: sha256(refresh), expiresAt: refreshExpires },
      }),
    ]);
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: Math.max(1, Math.floor((accessExpires.getTime() - now) / 1000)),
      refresh_token: refresh,
      scope: scopes.join(' '),
    };
  }

  /** Ends a connection: the grant, all its access tokens and refresh tokens, in one transaction. */
  private async endGrant(grantId: string, reason: string, actorUserId: string | null) {
    const now = new Date();
    const grant = await this.prisma.oAuthGrant.findUnique({
      where: { id: grantId },
      include: { client: { select: { name: true } } },
    });
    if (!grant || grant.revokedAt) return;
    await this.prisma.$transaction([
      this.prisma.oAuthGrant.update({
        where: { id: grantId },
        data: { revokedAt: now, revokedReason: reason },
      }),
      this.prisma.apiToken.updateMany({
        where: { oauthGrantId: grantId, revokedAt: null },
        data: { revokedAt: now },
      }),
      this.prisma.oAuthRefreshToken.updateMany({
        where: { grantId, usedAt: null },
        data: { usedAt: now },
      }),
    ]);
    const action =
      reason === 'refresh_reused'
        ? 'oauth.refresh_reused'
        : reason === 'code_reused'
          ? 'oauth.code_reused'
          : 'oauth.revoked';
    await this.audit.record({
      action,
      organizationId: grant.organizationId,
      actorUserId,
      resourceType: 'oauth_grant',
      resourceId: grantId,
      metadata: { app: grant.client.name, reason, person: grant.userId },
    });
  }

  // ---- revocation (RFC 7009) ----
  /** Always answers success for a token it does not know, so tokens cannot be probed. */
  async revoke(form: Form, authorization: string | undefined): Promise<void> {
    const client = await this.authenticateClient(form, authorization);
    const raw = str(form.token);
    if (!raw) throw new OAuthError('invalid_request', 'Send token.');
    const hash = sha256(raw);
    const refresh = await this.prisma.oAuthRefreshToken.findUnique({
      where: { tokenHash: hash },
      include: { grant: true },
    });
    if (refresh && refresh.grant.clientId === client.id) {
      await this.endGrant(refresh.grantId, 'app', null);
      return;
    }
    const access = await this.prisma.apiToken.findUnique({
      where: { tokenHash: hash },
      include: { oauthGrant: true },
    });
    if (access?.oauthGrant && access.oauthGrant.clientId === client.id && !access.revokedAt)
      await this.prisma.apiToken.update({
        where: { id: access.id },
        data: { revokedAt: new Date() },
      });
  }

  // ---- checks for the connector ----
  /** Whether a bearer token still works, so the connector can answer 401 and let the app refresh. */
  async bearerState(token: string): Promise<'ok' | 'invalid'> {
    const row = await this.prisma.apiToken.findUnique({
      where: { tokenHash: sha256(token) },
      select: { revokedAt: true, expiresAt: true },
    });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt < new Date())) return 'invalid';
    return 'ok';
  }

  // ---- connected apps ----
  async listConnected(userId: string) {
    const m = await this.access.organizationOf(userId);
    const admin = (['OWNER', 'ADMIN'] as string[]).includes(m.role);
    const rows = await this.prisma.oAuthGrant.findMany({
      where: {
        organizationId: m.organizationId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        ...(!admin && { userId }),
      },
      include: {
        client: true,
        user: { select: { name: true } },
        accessTokens: {
          orderBy: { lastUsedAt: { sort: 'desc', nulls: 'last' } },
          take: 1,
          select: { lastClient: true, lastUsedAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: rows.map((g) => ({
        id: g.id,
        appName: g.client.name,
        redirectHost: redirectHost(g.client.redirectUris[0] ?? ''),
        known: g.client.redirectUris.some((u) => this.known(u)),
        personName: g.user.name,
        mine: g.userId === userId,
        scopes: g.scopes as TokenScope[],
        projectIds: g.projectIds,
        createdAt: g.createdAt.toISOString(),
        lastUsedAt: (g.lastUsedAt ?? g.accessTokens[0]?.lastUsedAt ?? null)?.toISOString() ?? null,
        lastClient: g.accessTokens[0]?.lastClient ?? null,
        expiresAt: g.expiresAt.toISOString(),
      })),
    };
  }

  /** You can disconnect your own apps; Owners and Admins can disconnect anyone's in their organization. */
  async revokeGrant(user: { id: string; token?: unknown }, grantId: string) {
    this.noToken(user);
    const grant = await this.prisma.oAuthGrant.findUnique({ where: { id: grantId } });
    const missing = 'That connected app was not found.';
    if (!grant) throw new NotFoundException(missing);
    if (grant.userId !== user.id)
      await this.access.requireRoleFor(user.id, grant.organizationId, 'org.settings', missing);
    await this.endGrant(grantId, grant.userId === user.id ? 'user' : 'admin', user.id);
  }
}
