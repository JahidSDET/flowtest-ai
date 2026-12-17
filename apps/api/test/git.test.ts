import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { compareUrl, parseRepo } from '../src/git/git.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const def = (...steps: object[]) => ({ schemaVersion: 2, steps });
const nav = { id: 's1', type: 'navigate' as const, url: '{{baseUrl}}/' };

describe('repository addresses', () => {
  it('reads https, ssh and scp-style addresses', () => {
    expect(parseRepo('https://github.com/acme/tests.git')).toEqual({
      host: 'github.com',
      path: 'acme/tests',
      secure: true,
    });
    expect(parseRepo('git@git.corp.test:team/tests.git')).toEqual({
      host: 'git.corp.test',
      path: 'team/tests',
      secure: false,
    });
    expect(parseRepo('ssh://git@git.corp.test/team/tests')).toMatchObject({
      host: 'git.corp.test',
      secure: false,
    });
    expect(parseRepo('/some/local/path')).toBeNull();
    expect(parseRepo('file:///tmp/x')).toBeNull();
  });
  it('builds compare links for the common Git services', () => {
    const gh = parseRepo('https://github.com/acme/tests.git')!;
    expect(compareUrl('github', gh, 'main', 'flowtest/x')).toBe(
      'https://github.com/acme/tests/compare/main...flowtest%2Fx?expand=1',
    );
    const gl = parseRepo('https://gitlab.corp.test/team/tests.git')!;
    expect(compareUrl('generic', gl, 'main', 'b')).toContain('/-/merge_requests/new?');
    const bb = parseRepo('https://bitbucket.org/team/tests.git')!;
    expect(compareUrl('generic', bb, 'main', 'b')).toContain(
      '/pull-requests/new?source=b&dest=main',
    );
    expect(
      compareUrl('generic', parseRepo('https://git.corp.test/a/b.git')!, 'main', 'b'),
    ).toBeNull();
  });
});

describe.skipIf(!hasDb)('git connection and push (needs DATABASE_URL)', () => {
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
  it('only Owners and Admins connect; keys and tokens are never shown; QA engineers can push but not manage', async () => {
    const { owner, admin, qa, viewer, projectId } = await world();
    const url = `/api/v1/projects/${projectId}/git`;
    expect((await owner.get(url).expect(200)).body).toMatchObject({
      connection: null,
      totalTests: 0,
    });
    const token = {
      provider: 'github',
      url: 'https://github.com/acme/tests.git',
      branch: 'main',
      folder: 'playwright',
      defaultMode: 'pullRequest',
      auth: { kind: 'token', username: 'x-access-token', token: 'ghp_supersecret' },
    };
    await qa.put(url).send(token).expect(403);
    await viewer.put(url).send(token).expect(403);
    const saved = (await admin.put(url).send(token).expect(200)).body;
    expect(saved).toMatchObject({
      authKind: 'token',
      hasSecret: true,
      defaultMode: 'pullRequest',
      publicKey: null,
    });
    expect(JSON.stringify(saved)).not.toContain('ghp_supersecret');
    const row = await prisma.gitConnection.findFirstOrThrow({ where: { projectId } });
    expect(row.secret).not.toContain('ghp_supersecret');
    // changing only the branch keeps the saved token
    await admin
      .put(url)
      .send({ ...token, branch: 'develop', auth: { kind: 'token', username: 'x-access-token' } })
      .expect(200);
    expect((await prisma.gitConnection.findFirstOrThrow({ where: { projectId } })).secret).toBe(
      row.secret,
    );
    expect((await viewer.get(url).expect(200)).body.connection).toMatchObject({
      branch: 'develop',
    });
    await qa.post(`${url}/test`).expect(403);

    // validation says how to fix it
    await admin
      .put(url)
      .send({ ...token, url: 'git@github.com:acme/tests.git' })
      .expect(422);
    await admin
      .put(url)
      .send({ ...token, url: 'not a repo' })
      .expect(422);
    await admin
      .put(url)
      .send({ ...token, folder: '../etc' })
      .expect(422);
    await admin
      .put(url)
      .send({ ...token, branch: '--evil' })
      .expect(422);
    await admin
      .put(url)
      .send({ ...token, auth: { kind: 'deployKey', regenerate: false } })
      .expect(422);

    // a deploy key: the public key is shown, the private key is not
    const key = (
      await admin
        .put(url)
        .send({
          ...token,
          url: 'git@127.0.0.1:acme/tests.git',
          auth: { kind: 'deployKey', regenerate: false },
        })
        .expect(200)
    ).body;
    expect(key.publicKey).toMatch(/^ssh-ed25519 /);
    expect(JSON.stringify(key)).not.toContain('PRIVATE');
    const again = (
      await admin
        .put(url)
        .send({
          ...token,
          url: 'git@127.0.0.1:acme/tests.git',
          auth: { kind: 'deployKey', regenerate: false },
        })
        .expect(200)
    ).body;
    expect(again.publicKey).toBe(key.publicKey);

    const audit = await prisma.auditEvent.findMany({ where: { action: { startsWith: 'git.' } } });
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toMatch(/ghp_|PRIVATE/);

    await admin.delete(url).expect(204);
    expect((await owner.get(url).expect(200)).body.connection).toBeNull();
  });

  it('refuses to push without a connection or tests, reports an unreachable server and records it', async () => {
    const { owner, qa, viewer, projectId } = await world();
    const url = `/api/v1/projects/${projectId}/git`;
    const push = { mode: 'direct', message: 'Update' };
    await owner.post(`${url}/push`).send(push).expect(404);
    await owner.post(`${url}/preview`).send(push).expect(404);
    await owner
      .put(url)
      .send({
        provider: 'generic',
        url: 'git@127.0.0.1:acme/tests.git',
        branch: 'main',
        folder: 'playwright',
        defaultMode: 'direct',
        auth: { kind: 'deployKey', regenerate: false },
      })
      .expect(200);
    await viewer.post(`${url}/push`).send(push).expect(403);
    await viewer.post(`${url}/preview`).send(push).expect(403);
    const emptyPreview = await qa.post(`${url}/preview`).send(push).expect(422);
    expect(emptyPreview.body.error.message).toMatch(/no tests to push/);
    const empty = await qa.post(`${url}/push`).send(push).expect(422);
    expect(empty.body.error.message).toMatch(/no tests to push/);

    await qa
      .post(`/api/v1/projects/${projectId}/tests`)
      .send({ name: 'Home page', definition: def(nav) })
      .expect(201);
    expect((await qa.get(url).expect(200)).body).toMatchObject({ totalTests: 1, changedTests: 1 });
    const failed = await qa.post(`${url}/push`).send(push).expect(422);
    expect(failed.body.error.message.length).toBeGreaterThan(10);
    const history = (await qa.get(`${url}/history`).expect(200)).body.items;
    expect(history[0]).toMatchObject({ status: 'failed', branch: 'main' });
    expect(await prisma.auditEvent.count({ where: { action: 'git.push_failed' } })).toBe(2);
    await qa
      .post(`${url}/push`)
      .send({ ...push, message: '' })
      .expect(422);
  });
});
