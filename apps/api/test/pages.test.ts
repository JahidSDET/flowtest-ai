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

describe.skipIf(!hasDb)('pages and elements (needs DATABASE_URL)', () => {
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

  const target = (name: string) => ({
    description: name,
    locators: [{ kind: 'role' as const, value: 'button', name }],
  });

  it('creates a page, adds an element and lists it with its locators', async () => {
    const w = await world();
    const page = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/pages`)
        .send({ name: 'Login', urlPatterns: ['/login'] })
        .expect(201)
    ).body;
    expect(page.kind).toBe('PAGE');
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Sign in button', target: target('Sign in') })
        .expect(201)
    ).body;
    expect(el.currentVersion).toBe(1);
    const detail = (await w.viewer.get(`/api/v1/pages/${page.id}`).expect(200)).body;
    expect(detail.elementCount).toBe(1);
    expect(detail.elements[0].target.locators[0].name).toBe('Sign in');
    const list = (await w.viewer.get(`/api/v1/projects/${w.projectId}/pages`).expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0].elementCount).toBe(1);
  });

  it('keeps names unique per project and per page with a plain message', async () => {
    const w = await world();
    const make = (name: string) =>
      w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name });
    const a = (await make('Login').expect(201)).body;
    const dup = await make('Login').expect(409);
    expect(dup.body.message ?? dup.body.error?.message).toMatch(/already has a page/);
    const addEl = (pageId: string) =>
      w.qa.post(`/api/v1/pages/${pageId}/elements`).send({ name: 'Submit', target: target('Go') });
    await addEl(a.id).expect(201);
    await addEl(a.id).expect(409);
    const b = (await make('Checkout').expect(201)).body;
    await addEl(b.id).expect(201);
  });

  it('versions locators: saves, skips identical saves, refuses stale edits, restores', async () => {
    const w = await world();
    const page = (
      await w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'Login' }).expect(201)
    ).body;
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Sign in button', target: target('Sign in') })
        .expect(201)
    ).body;
    const url = `/api/v1/elements/${el.id}/versions`;
    const same = await w.qa
      .post(url)
      .send({ target: target('Sign in') })
      .expect(201);
    expect(same.body.changed).toBe(false);
    const v2 = await w.qa
      .post(url)
      .send({ target: target('Log in'), baseVersion: 1, note: 'Renamed in the app' })
      .expect(201);
    expect(v2.body).toMatchObject({ changed: true, version: { version: 2 } });
    await w.qa
      .post(url)
      .send({ target: target('Enter'), baseVersion: 1 })
      .expect(409);
    const restored = await w.qa.post(`${url}/1/restore`).expect(201);
    expect(restored.body.version.version).toBe(3);
    const now = (await w.qa.get(`/api/v1/elements/${el.id}`).expect(200)).body;
    expect(now.target.locators[0].name).toBe('Sign in');
    const hist = (await w.qa.get(url).expect(200)).body;
    expect(hist.items.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
    const old = (await w.qa.get(`${url}/2`).expect(200)).body;
    expect(old.target.locators[0].name).toBe('Log in');
  });

  it('archives and restores pages and elements, and hides archived ones by default', async () => {
    const w = await world();
    const page = (
      await w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'Login' }).expect(201)
    ).body;
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Sign in button', target: target('Sign in') })
        .expect(201)
    ).body;
    expect((await w.qa.post(`/api/v1/elements/${el.id}/archive`).expect(200)).body.archived).toBe(
      true,
    );
    expect((await w.qa.get(`/api/v1/pages/${page.id}`).expect(200)).body.elementCount).toBe(0);
    await w.qa.post(`/api/v1/elements/${el.id}/unarchive`).expect(200);
    await w.qa.post(`/api/v1/pages/${page.id}/archive`).expect(200);
    const base = `/api/v1/projects/${w.projectId}/pages`;
    expect((await w.qa.get(base).expect(200)).body.items).toHaveLength(0);
    expect((await w.qa.get(`${base}?archived=only`).expect(200)).body.items).toHaveLength(1);
    await w.qa.post(`/api/v1/pages/${page.id}/unarchive`).expect(200);
  });

  it('lets viewers read but not change, and renames', async () => {
    const w = await world();
    const page = (
      await w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'Login' }).expect(201)
    ).body;
    await w.viewer.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'X' }).expect(403);
    await w.viewer.patch(`/api/v1/pages/${page.id}`).send({ name: 'Y' }).expect(403);
    await w.viewer.get(`/api/v1/pages/${page.id}`).expect(200);
    const renamed = await w.qa
      .patch(`/api/v1/pages/${page.id}`)
      .send({ name: 'Sign-in' })
      .expect(200);
    expect(renamed.body.name).toBe('Sign-in');
  });

  it('exports an element step with the current locators of its element', async () => {
    const w = await world();
    const page = (
      await w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'Login' }).expect(201)
    ).body;
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Sign in button', target: target('Sign in') })
        .expect(201)
    ).body;
    const t = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/tests`)
        .send({
          name: 'Login works',
          definition: {
            schemaVersion: 2,
            steps: [
              { id: 's1', type: 'click', target: { elementId: el.id, ...target('Sign in') } },
            ],
          },
        })
        .expect(201)
    ).body;
    // Fix the element once: the test is not edited.
    await w.qa
      .post(`/api/v1/elements/${el.id}/versions`)
      .send({ target: target('Log in') })
      .expect(201);
    const files = (await w.qa.post(`/api/v1/tests/${t.id}/export/preview`).send({}).expect(200))
      .body.files as { path: string; content: string }[];
    const spec = files.find((f) => f.path.startsWith('tests/'))!;
    expect(spec.content).toContain("name: 'Log in'");
    expect(spec.content).not.toContain("name: 'Sign in'");
    expect(spec.content).not.toContain('elementId');
  });

  it('lists elements for pickers and shows which tests and groups use them', async () => {
    const w = await world();
    const page = (
      await w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'Login' }).expect(201)
    ).body;
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Sign in button', target: target('Sign in') })
        .expect(201)
    ).body;
    const step = { id: 's1', type: 'click', target: { elementId: el.id, ...target('Sign in') } };
    await w.qa
      .post(`/api/v1/projects/${w.projectId}/tests`)
      .send({ name: 'Login works', definition: { schemaVersion: 2, steps: [step] } })
      .expect(201);
    await w.qa
      .post(`/api/v1/projects/${w.projectId}/step-groups`)
      .send({ name: 'Sign in', definition: { schemaVersion: 2, steps: [step] } })
      .expect(201);
    const list = (await w.viewer.get(`/api/v1/projects/${w.projectId}/elements`).expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ pageName: 'Login', usedBy: 2 });
    const usage = (await w.viewer.get(`/api/v1/elements/${el.id}/usage`).expect(200)).body;
    expect(usage.tests.map((t: { name: string }) => t.name)).toEqual(['Login works']);
    expect(usage.stepGroups.map((t: { name: string }) => t.name)).toEqual(['Sign in']);
    await w.qa.post(`/api/v1/pages/${page.id}/archive`).expect(200);
    expect(
      (await w.qa.get(`/api/v1/projects/${w.projectId}/elements`).expect(200)).body.items,
    ).toHaveLength(0);
  });

  it('exports one class per page in the page-object style', async () => {
    const w = await world();
    const page = (
      await w.qa.post(`/api/v1/projects/${w.projectId}/pages`).send({ name: 'Login' }).expect(201)
    ).body;
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Sign in button', target: target('Sign in') })
        .expect(201)
    ).body;
    const t = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/tests`)
        .send({
          name: 'Login works',
          definition: {
            schemaVersion: 2,
            steps: [
              { id: 's1', type: 'click', target: { elementId: el.id, ...target('Sign in') } },
            ],
          },
        })
        .expect(201)
    ).body;
    await w.qa
      .post(`/api/v1/elements/${el.id}/versions`)
      .send({ target: target('Log in') })
      .expect(201);
    const files = (
      await w.qa
        .post(`/api/v1/tests/${t.id}/export/preview`)
        .send({ style: 'pageObjects' })
        .expect(200)
    ).body.files as { path: string; content: string }[];
    const get = (p: string) => files.find((f) => f.path === p)?.content ?? '';
    expect(get('pages/login.page.ts')).toContain("name: 'Log in'");
    expect(get('tests/login-works.spec.ts')).toContain('await loginPage.signInButton.click();');
  });
});
