import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { resetOAuthLimits } from '../src/oauth/oauth-http.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

describe.skipIf(!hasDb)('OAuth sign-in for the remote connector (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    process.env.APP_URL = ORIGIN;
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/setup.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    await configureApp(app);
    await app.init();
    await app.listen(0, '127.0.0.1');
    prisma = createPrisma();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    app.get(RateLimitGuard).reset();
    resetOAuthLimits();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings","OAuthClient" CASCADE',
    );
  });

  async function signIn(email: string) {
    const agent = request.agent(http());
    await agent
      .post('/api/v1/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD })
      .expect(200);
    return agent;
  }
  async function world() {
    const setup = await request(http())
      .post('/api/v1/setup')
      .send({
        adminName: 'Olive Owner',
        adminEmail: 'owner@acme.test',
        adminPassword: PASSWORD,
        organizationName: 'Acme QA',
        createSampleProject: false,
      })
      .expect(201);
    const orgId = setup.body.organizationId as string;
    const owner = await signIn('owner@acme.test');
    const shop = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201)).body;
    const blog = (await owner.post('/api/v1/projects').send({ name: 'Blog' }).expect(201)).body;
    return { orgId, owner, shopId: shop.id as string, blogId: blog.id as string };
  }

  const register = async (redirect_uris = [CALLBACK]) =>
    (
      await request(http())
        .post('/api/v1/oauth/register')
        .set('Origin', 'https://claude.ai')
        .send({ client_name: 'Claude', redirect_uris })
        .expect(201)
    ).body as { client_id: string };

  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
  };

  async function authorize(
    clientId: string,
    challenge: string,
    extra: Record<string, string> = {},
  ) {
    const res = await request(http())
      .get('/api/v1/oauth/authorize')
      .query({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'xyz',
        scope: 'read write',
        resource: `${ORIGIN}/api/v1/mcp`,
        ...extra,
      })
      .expect(302);
    return new URL(res.headers.location!);
  }

  async function connect(w: Awaited<ReturnType<typeof world>>, decision: object = {}) {
    const client = await register();
    const { verifier, challenge } = pkce();
    const consentUrl = await authorize(client.client_id, challenge);
    const requestId = consentUrl.searchParams.get('request')!;
    const decided = await w.owner
      .post(`/api/v1/oauth/requests/${requestId}/decision`)
      .set('Origin', ORIGIN)
      .send({ approve: true, scopes: ['read'], projectIds: [w.shopId], ...decision })
      .expect(200);
    const back = new URL(decided.body.redirectTo);
    const code = back.searchParams.get('code')!;
    const tokens = await request(http())
      .post('/api/v1/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: client.client_id,
        code_verifier: verifier,
      })
      .expect(200);
    return {
      client,
      code,
      verifier,
      back,
      tokens: tokens.body as {
        access_token: string;
        refresh_token: string;
        token_type: string;
        scope: string;
        expires_in: number;
      },
    };
  }

  const rpc = (token: string | undefined, method = 'tools/list', params: object = {}) => {
    const r = request(http())
      .post('/api/v1/mcp')
      .set('Accept', 'application/json, text/event-stream');
    return (token ? r.set('Authorization', `Bearer ${token}`) : r).send({
      jsonrpc: '2.0',
      id: 1,
      method,
      params,
    });
  };

  it('publishes discovery metadata and points the connector 401 at it', async () => {
    const prm = await request(http())
      .get('/.well-known/oauth-protected-resource/api/v1/mcp')
      .expect(200);
    expect(prm.body.resource).toBe(`${ORIGIN}/api/v1/mcp`);
    expect(prm.body.authorization_servers).toEqual([ORIGIN]);
    const asm = await request(http()).get('/.well-known/oauth-authorization-server').expect(200);
    expect(asm.body.code_challenge_methods_supported).toEqual(['S256']);
    expect(asm.body.registration_endpoint).toBe(`${ORIGIN}/api/v1/oauth/register`);
    const res = await rpc(undefined).expect(401);
    expect(res.headers['www-authenticate']).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/v1/mcp"`,
    );
  });

  it('runs the whole flow: register, consent, code, tokens, connector, refresh', async () => {
    const w = await world();
    // The consent screen shows what the app asked for, its return host and the projects.
    const client = await register();
    const { challenge } = pkce();
    const consentUrl = await authorize(client.client_id, challenge);
    expect(consentUrl.pathname).toBe('/oauth/consent');
    const screen = await w.owner
      .get(`/api/v1/oauth/requests/${consentUrl.searchParams.get('request')}`)
      .expect(200);
    expect(screen.body.client).toMatchObject({
      name: 'Claude',
      redirectHost: 'claude.ai',
      known: true,
    });
    expect(screen.body.scopes).toEqual(['read', 'write']);
    expect(screen.body.projects.map((p: { name: string }) => p.name)).toEqual(['Blog', 'Shop']);

    const c = await connect(w);
    expect(c.back.origin + c.back.pathname).toBe(CALLBACK);
    expect(c.back.searchParams.get('state')).toBe('xyz');
    expect(c.back.searchParams.get('iss')).toBe(ORIGIN);
    expect(c.tokens).toMatchObject({ token_type: 'Bearer', scope: 'read' });
    expect(c.tokens.access_token).toMatch(/^ft_oa_/);
    expect(Number(c.tokens.expires_in)).toBeGreaterThan(3000);

    // The token works through the connector, but only for the allowed project and only to read.
    const listed = await rpc(c.tokens.access_token, 'tools/call', {
      name: 'list_projects',
      arguments: {},
    }).expect(200);
    expect(JSON.stringify(listed.body.result)).toContain('Shop');
    const http2 = request(http());
    await http2
      .get(`/api/v1/projects/${w.blogId}/tests`)
      .set('Authorization', `Bearer ${c.tokens.access_token}`)
      .expect(404);
    await request(http())
      .post(`/api/v1/projects/${w.shopId}/tests`)
      .set('Authorization', `Bearer ${c.tokens.access_token}`)
      .send({ name: 'x' })
      .expect(403);

    // A refresh token works once and gives a new pair; the access token is not listed with API tokens.
    const r1 = await request(http())
      .post('/api/v1/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        refresh_token: c.tokens.refresh_token,
        client_id: c.client.client_id,
      })
      .expect(200);
    expect(r1.body.refresh_token).not.toBe(c.tokens.refresh_token);
    await rpc(r1.body.access_token).expect(200);
    const apiTokens = (await w.owner.get(`/api/v1/organizations/${w.orgId}/api-tokens`).expect(200))
      .body;
    expect(apiTokens.items).toHaveLength(0);

    const apps = (await w.owner.get('/api/v1/connected-apps').expect(200)).body.items;
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      appName: 'Claude',
      mine: true,
      scopes: ['read'],
      projectIds: [w.shopId],
    });
  });

  it('ends the whole connection when a spent refresh token comes back', async () => {
    const w = await world();
    const c = await connect(w);
    const refresh = (token: string) =>
      request(http())
        .post('/api/v1/oauth/token')
        .type('form')
        .send({ grant_type: 'refresh_token', refresh_token: token, client_id: c.client.client_id });
    const r1 = (await refresh(c.tokens.refresh_token).expect(200)).body;
    await refresh(c.tokens.refresh_token).expect(400);
    // Both the thief's and the real app's tokens stop working.
    await refresh(r1.refresh_token).expect(400);
    await rpc(r1.access_token).expect(401);
    expect((await w.owner.get('/api/v1/connected-apps').expect(200)).body.items).toHaveLength(0);
    const audit = await prisma.auditEvent.findMany({ where: { action: 'oauth.refresh_reused' } });
    expect(audit).toHaveLength(1);
  });

  it('refuses a reused code, a wrong verifier and a wrong return address', async () => {
    const w = await world();
    const c = await connect(w);
    const again = await request(http())
      .post('/api/v1/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code: c.code,
        redirect_uri: CALLBACK,
        client_id: c.client.client_id,
        code_verifier: c.verifier,
      })
      .expect(400);
    expect(again.body.error).toBe('invalid_grant');
    // The reuse ended the tokens issued from that code.
    await rpc(c.tokens.access_token).expect(401);

    const client = await register();
    const { challenge } = pkce();
    const req = (await authorize(client.client_id, challenge)).searchParams.get('request')!;
    const code = new URL(
      (
        await w.owner
          .post(`/api/v1/oauth/requests/${req}/decision`)
          .set('Origin', ORIGIN)
          .send({ approve: true, scopes: ['read'] })
          .expect(200)
      ).body.redirectTo,
    ).searchParams.get('code')!;
    const bad = await request(http())
      .post('/api/v1/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: client.client_id,
        code_verifier: pkce().verifier,
      })
      .expect(400);
    expect(bad.body.error_description).toMatch(/PKCE/);

    // An unregistered return address never receives anything: FlowTest shows its own error screen.
    const evil = await authorize(client.client_id, challenge, {
      redirect_uri: 'https://evil.example/cb',
    });
    expect(evil.origin).toBe(ORIGIN);
    expect(evil.searchParams.get('error')).toBe('bad_redirect');
    // A missing PKCE challenge goes back to the app as an error.
    const noPkce = await authorize(client.client_id, '', {});
    expect(noPkce.origin).toBe('https://claude.ai');
    expect(noPkce.searchParams.get('error')).toBe('invalid_request');
  });

  it('refuses unsafe registrations and cross-site consent', async () => {
    const w = await world();
    await request(http())
      .post('/api/v1/oauth/register')
      .send({ client_name: 'x', redirect_uris: ['http://evil.example/cb'] })
      .expect(400);
    await request(http())
      .post('/api/v1/oauth/register')
      .send({ client_name: 'x', redirect_uris: ['javascript:alert(1)'] })
      .expect(400);
    const client = await register();
    const req = (await authorize(client.client_id, pkce().challenge)).searchParams.get('request')!;
    // A forged form on another site cannot approve with the person's cookie.
    await w.owner
      .post(`/api/v1/oauth/requests/${req}/decision`)
      .set('Origin', 'https://evil.example')
      .send({ approve: true, scopes: ['read'] })
      .expect(403);
    // An API token cannot approve apps.
    const tok = (
      await w.owner
        .post(`/api/v1/organizations/${w.orgId}/api-tokens`)
        .send({ name: 't', scopes: ['read', 'write'] })
        .expect(201)
    ).body.token;
    await request(http())
      .get(`/api/v1/oauth/requests/${req}`)
      .set('Authorization', `Bearer ${tok}`)
      .expect(403);
    // Asking for more than the app requested is refused; denying sends access_denied back.
    await w.owner
      .post(`/api/v1/oauth/requests/${req}/decision`)
      .set('Origin', ORIGIN)
      .send({ approve: true, scopes: ['run'] })
      .expect(422);
    const denied = await w.owner
      .post(`/api/v1/oauth/requests/${req}/decision`)
      .set('Origin', ORIGIN)
      .send({ approve: false })
      .expect(200);
    expect(new URL(denied.body.redirectTo).searchParams.get('error')).toBe('access_denied');
    // A request is answered once.
    await w.owner
      .post(`/api/v1/oauth/requests/${req}/decision`)
      .set('Origin', ORIGIN)
      .send({ approve: true, scopes: ['read'] })
      .expect(422);
  });

  it('disconnects from Connected apps and through the revocation endpoint', async () => {
    const w = await world();
    const c = await connect(w);
    const apps = (await w.owner.get('/api/v1/connected-apps').expect(200)).body.items;
    await w.owner.delete(`/api/v1/connected-apps/${apps[0].id}`).set('Origin', ORIGIN).expect(204);
    await rpc(c.tokens.access_token).expect(401);
    const audit = await prisma.auditEvent.findMany({ where: { action: 'oauth.revoked' } });
    expect(audit).toHaveLength(1);

    const d = await connect(w);
    await request(http())
      .post('/api/v1/oauth/revoke')
      .type('form')
      .send({ token: d.tokens.refresh_token, client_id: d.client.client_id })
      .expect(200);
    await rpc(d.tokens.access_token).expect(401);
    // Unknown tokens answer the same, so nothing can be probed.
    await request(http())
      .post('/api/v1/oauth/revoke')
      .type('form')
      .send({ token: 'nope', client_id: d.client.client_id })
      .expect(200);
  });

  it('stops expired access tokens at the connector and the API', async () => {
    const w = await world();
    const c = await connect(w);
    await prisma.apiToken.updateMany({
      where: { oauthGrantId: { not: null } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await rpc(c.tokens.access_token).expect(401);
    expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
    await request(http())
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${c.tokens.access_token}`)
      .expect(401);
  });
});
