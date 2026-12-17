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

describe.skipIf(!hasDb)('organize my tests (needs DATABASE_URL)', () => {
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

  const button = (id: string, name: string) => ({
    id,
    type: 'click' as const,
    target: { locators: [{ kind: 'role' as const, value: 'button', name }] },
  });
  const field = (id: string, label: string, value: string) => ({
    id,
    type: 'fill' as const,
    target: { locators: [{ kind: 'label' as const, value: label }] },
    value,
  });
  const nav = (id: string, url: string) => ({ id, type: 'navigate' as const, url });

  async function makeTest(
    a: ReturnType<typeof request.agent>,
    projectId: string,
    name: string,
    steps: object[],
  ) {
    return (
      await a
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name, definition: { schemaVersion: 2, steps } })
        .expect(201)
    ).body.id as string;
  }
  const current = async (a: ReturnType<typeof request.agent>, id: string) =>
    (await a.get(`/api/v1/tests/${id}`).expect(200)).body;

  it('previews without changing anything, then applies only with confirmation', async () => {
    const w = await world();
    const t1 = await makeTest(w.qa, w.projectId, 'Sign in', [
      nav('a', '{{baseUrl}}/login'),
      field('b', 'Email', 'a@b.c'),
      button('c', 'Sign in'),
    ]);
    const t2 = await makeTest(w.qa, w.projectId, 'Bad password', [
      nav('a', 'https://shop.test/login'),
      button('c', 'Sign in'),
    ]);
    const plan = (await w.qa.post(`/api/v1/projects/${w.projectId}/organize/preview`).expect(200))
      .body;
    expect(plan.summary).toMatchObject({ targets: 3, newElements: 2, newPages: 1 });
    expect(plan.pages[0].name).toBe('Login page');
    expect(await current(w.qa, t1).then((t) => t.currentVersion)).toBe(1);
    expect(
      (await w.qa.get(`/api/v1/projects/${w.projectId}/pages`).expect(200)).body.items,
    ).toHaveLength(0);

    const basis = plan.tests.map((t: { testId: string; version: number }) => ({
      testId: t.testId,
      version: t.version,
    }));
    // Viewers cannot organize; a missing confirmation changes nothing.
    await w.viewer.post(`/api/v1/projects/${w.projectId}/organize/preview`).expect(403);
    await w.qa.post(`/api/v1/projects/${w.projectId}/organize/apply`).send({ basis }).expect(422);

    const signIn = plan.elements.find((e: { name: string }) => e.name === 'Sign in button');
    const res = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/organize/apply`)
        .send({ confirm: true, basis, elementNames: { [signIn.key]: 'Submit' } })
        .expect(200)
    ).body;
    expect(res).toMatchObject({
      changedTests: 2,
      createdPages: 1,
      createdElements: 2,
      skipped: [],
      keptEdits: [],
    });
    const after = await current(w.qa, t2);
    expect(after.currentVersion).toBe(2);
    const step = after.definition.steps[1];
    expect(step.target.elementId).toBeTruthy();
    expect(step.target.locators[0].name).toBe('Sign in');
    const pages = (await w.qa.get(`/api/v1/projects/${w.projectId}/pages`).expect(200)).body.items;
    expect(pages.map((p: { name: string }) => p.name)).toEqual(['Login page']);
    const versions = (await w.qa.get(`/api/v1/tests/${t2}/versions`).expect(200)).body.items;
    expect(versions[0].note).toBe('Organized into pages');

    // A second dry run finds nothing left to do.
    const again = (await w.qa.post(`/api/v1/projects/${w.projectId}/organize/preview`).expect(200))
      .body;
    expect(again.summary).toMatchObject({ targets: 0, alreadyLinked: 3 });
  });

  it('keeps edits made between the dry run and apply, and between apply and undo', async () => {
    const w = await world();
    const t1 = await makeTest(w.qa, w.projectId, 'Sign in', [
      nav('a', '/login'),
      field('b', 'Email', 'a@b.c'),
      button('c', 'Sign in'),
    ]);
    await w.qa.post(`/api/v1/projects/${w.projectId}/organize/preview`).expect(200);
    // Someone changes the email field's locator after the dry run.
    const edited = field('b', 'E-mail address', 'a@b.c');
    await w.qa
      .post(`/api/v1/tests/${t1}/versions`)
      .send({
        definition: {
          schemaVersion: 2,
          steps: [nav('a', '/login'), edited, button('c', 'Sign in')],
        },
      })
      .expect(201);
    const res = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/organize/apply`)
        .send({ confirm: true, basis: [{ testId: t1, version: 1 }] })
        .expect(200)
    ).body;
    expect(res.keptEdits).toEqual([{ testId: t1, name: 'Sign in', steps: 1 }]);
    let t = await current(w.qa, t1);
    expect(t.definition.steps[1]).toEqual(edited);
    expect(t.definition.steps[2].target.elementId).toBeTruthy();

    // After apply, someone adds a step. Undo puts the button back inline and keeps the new step.
    const extra = button('d', 'Help');
    await w.qa
      .post(`/api/v1/tests/${t1}/versions`)
      .send({ definition: { schemaVersion: 2, steps: [...t.definition.steps, extra] } })
      .expect(201);
    const runs = (await w.qa.get(`/api/v1/projects/${w.projectId}/organize/runs`).expect(200)).body
      .items;
    expect(runs).toHaveLength(1);
    const undo = (await w.qa.post(`/api/v1/organize-runs/${runs[0].id}/undo`).expect(200)).body;
    expect(undo.changedTests).toBe(1);
    t = await current(w.qa, t1);
    expect(t.definition.steps.map((s: { id: string }) => s.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(t.definition.steps[2].target.elementId).toBeUndefined();
    expect(t.definition.steps[1]).toEqual(edited);
    // Elements nobody uses any more are archived, not deleted; undo works once.
    const pages = (await w.qa.get(`/api/v1/projects/${w.projectId}/pages`).expect(200)).body.items;
    expect(pages).toHaveLength(0);
    await w.qa.post(`/api/v1/organize-runs/${runs[0].id}/undo`).expect(422);
    const audit = await prisma.auditEvent.findMany({
      where: { action: { in: ['tests.organized', 'tests.organize_undone'] } },
    });
    expect(audit).toHaveLength(2);
  });

  it('reuses existing elements and merges near-duplicates only when asked', async () => {
    const w = await world();
    const page = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/pages`)
        .send({ name: 'Search', urlPatterns: ['/search'] })
        .expect(201)
    ).body;
    const el = (
      await w.qa
        .post(`/api/v1/pages/${page.id}/elements`)
        .send({ name: 'Go', target: { locators: [{ kind: 'role', value: 'button', name: 'Go' }] } })
        .expect(201)
    ).body;
    const t1 = await makeTest(w.qa, w.projectId, 'Find', [
      nav('a', '/search'),
      button('b', 'Go'),
      button('c', 'Search'),
      field('d', 'Search', 'shoes'),
    ]);
    const plan = (await w.qa.post(`/api/v1/projects/${w.projectId}/organize/preview`).expect(200))
      .body;
    expect(plan.summary).toMatchObject({ reusedElements: 1, newElements: 2, reusedPages: 1 });
    expect(plan.nearDuplicates).toHaveLength(1);
    const res = (
      await w.qa
        .post(`/api/v1/projects/${w.projectId}/organize/apply`)
        .send({
          confirm: true,
          basis: [{ testId: t1, version: 1 }],
          merges: [plan.nearDuplicates[0].keys],
        })
        .expect(200)
    ).body;
    expect(res.createdElements).toBe(1);
    const t = await current(w.qa, t1);
    expect(t.definition.steps[1].target.elementId).toBe(el.id);
    expect(t.definition.steps[2].target.elementId).toBe(t.definition.steps[3].target.elementId);
    const merged = (
      await w.qa.get(`/api/v1/elements/${t.definition.steps[2].target.elementId}`).expect(200)
    ).body;
    expect(merged.target.locators).toHaveLength(2);
  });
});
