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

describe.skipIf(!hasDb)('Tests made by Claude (needs DATABASE_URL)', () => {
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

  it('marks tests made through the connector and lets only a person approve them', async () => {
    const w = await world();
    const token = (
      await w.owner
        .post(`/api/v1/organizations/${w.orgId}/api-tokens`)
        .send({ name: 'Claude', scopes: ['write'] })
        .expect(201)
    ).body.token as string;
    const byClaude = (
      await request(http())
        .post(`/api/v1/projects/${w.projectId}/tests`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-FlowTest-Client', 'mcp/create_test')
        .send({ name: 'Made by Claude' })
        .expect(201)
    ).body;
    expect(byClaude).toMatchObject({ createdByClaude: true, reviewNeeded: true });
    const byPerson = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/tests`)
        .send({ name: 'By hand' })
        .expect(201)
    ).body;
    expect(byPerson).toMatchObject({ createdByClaude: false, reviewNeeded: false });

    await request(http())
      .post(`/api/v1/tests/${byClaude.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    await w.viewer.post(`/api/v1/tests/${byClaude.id}/review`).expect(403);
    const done = await w.qa.post(`/api/v1/tests/${byClaude.id}/review`).expect(200);
    expect(done.body).toMatchObject({ createdByClaude: true, reviewNeeded: false });
    const list = (await w.owner.get(`/api/v1/projects/${w.projectId}/tests`).expect(200)).body
      .items;
    expect(list.find((t: { id: string }) => t.id === byClaude.id).reviewNeeded).toBe(false);
  });
});
