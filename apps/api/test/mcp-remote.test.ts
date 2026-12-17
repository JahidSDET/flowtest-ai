import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

describe.skipIf(!hasDb)('remote connector at /api/v1/mcp (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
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
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings" CASCADE',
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
  async function addMember(owner: ReturnType<typeof request.agent>, orgId: string, role: string) {
    const email = `${role.toLowerCase()}@acme.test`;
    const inv = await owner
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .send({ email, role })
      .expect(201);
    const token = new URL(inv.body.link).searchParams.get('token')!;
    await request(http())
      .post('/api/v1/invitations/accept')
      .send({ token, name: role, password: PASSWORD })
      .expect(204);
    return signIn(email);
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
    const admin = await addMember(owner, orgId, 'ADMIN');
    const qa = await addMember(owner, orgId, 'QA_ENGINEER');
    const viewer = await addMember(owner, orgId, 'VIEWER');
    const project = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201)).body;
    return { orgId, owner, admin, qa, viewer, projectId: project.id as string };
  }

  const rpc = (token: string | undefined, body: object) => {
    const r = request(http())
      .post('/api/v1/mcp')
      .set('Accept', 'application/json, text/event-stream');
    return (token ? r.set('Authorization', `Bearer ${token}`) : r).send(body);
  };
  const makeToken = async (a: ReturnType<typeof request.agent>, orgId: string, scopes: string[]) =>
    (
      await a
        .post(`/api/v1/organizations/${orgId}/api-tokens`)
        .send({ name: 'Claude', scopes })
        .expect(201)
    ).body.token as string;

  it('refuses a call without an API token', async () => {
    await world();
    const res = await rpc(undefined, { jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
    expect(res.headers['www-authenticate']).toMatch(/Bearer/);
    expect(res.body.error.message).toMatch(/API token/);
    await request(http()).get('/api/v1/mcp').expect(405);
  });

  it("lists the tools and runs one through the normal API with the token's own limits", async () => {
    const w = await world();
    const token = await makeToken(w.owner, w.orgId, ['read']);
    const list = await rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(200);
    const names = list.body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['list_projects', 'create_test', 'run_test']));
    const call = await rpc(token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: {} },
    }).expect(200);
    expect(JSON.stringify(call.body.result)).toContain('Shop');
    // A read-only token cannot change anything, even through Claude.
    const denied = await rpc(token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'create_test',
        arguments: {
          projectId: w.projectId,
          name: 'Nope',
          definition: { schemaVersion: 2, steps: [] },
        },
      },
    }).expect(200);
    expect(denied.body.result.isError).toBe(true);
    const tests = (await w.owner.get(`/api/v1/projects/${w.projectId}/tests`).expect(200)).body;
    expect(tests.items).toHaveLength(0);
  });

  it('shows in the token list that Claude used it, and the tool', async () => {
    const w = await world();
    const token = await makeToken(w.owner, w.orgId, ['read']);
    const before = (await w.owner.get(`/api/v1/organizations/${w.orgId}/api-tokens`).expect(200))
      .body.items[0];
    expect(before.lastClient).toBeNull();
    await rpc(token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: {} },
    }).expect(200);
    // The usage mark is written in the background: wait for it.
    let after: { lastClient: string | null } | undefined;
    for (let n = 0; n < 20 && !after?.lastClient; n++) {
      await new Promise((r) => setTimeout(r, 100));
      after = (await w.owner.get(`/api/v1/organizations/${w.orgId}/api-tokens`).expect(200)).body
        .items[0];
    }
    expect(after?.lastClient).toBe('mcp/list_projects');
  });
});
