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

const SPEC = `
openapi: 3.0.3
info: { title: Shop, version: '1' }
security: [{ bearer: [] }]
paths:
  /orders:
    post:
      requestBody:
        content:
          application/json:
            schema: { type: object, required: [sku], properties: { sku: { type: string } } }
      responses:
        '201':
          content:
            application/json:
              schema: { type: object, required: [id], properties: { id: { type: integer } } }
`;

describe.skipIf(!hasDb)('API projects (needs DATABASE_URL)', () => {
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

  async function setup() {
    await request(http())
      .post('/api/v1/setup')
      .send({
        adminName: 'Olive Owner',
        adminEmail: 'owner@acme.test',
        adminPassword: PASSWORD,
        organizationName: 'Acme QA',
      })
      .expect(201);
    const owner = request.agent(http());
    await owner
      .post('/api/v1/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email: 'owner@acme.test', password: PASSWORD })
      .expect(200);
    const ui = (await owner.get('/api/v1/projects').expect(200)).body.items[0];
    const apiProject = (
      await owner.post('/api/v1/projects').send({ name: 'Shop API', kind: 'API' }).expect(201)
    ).body;
    return { owner, ui, apiProject };
  }
  const click = {
    id: 'c1',
    type: 'click',
    target: { locators: [{ kind: 'css', value: 'a' }] },
  };

  it('makes UI projects by default and API projects when asked', async () => {
    const { ui, apiProject } = await setup();
    expect(ui.kind).toBe('UI');
    expect(apiProject.kind).toBe('API');
  });

  it('keeps browser steps out of API projects, with a way to fix it', async () => {
    const { owner, apiProject } = await setup();
    const res = await owner
      .post(`/api/v1/projects/${apiProject.id}/tests`)
      .send({ name: 'Bad', definition: { schemaVersion: 3, steps: [click] } })
      .expect(422);
    expect(JSON.stringify(res.body)).toContain('Move browser steps to a UI project');
    await owner
      .post(`/api/v1/projects/${apiProject.id}/tests`)
      .send({
        name: 'Good',
        definition: {
          schemaVersion: 3,
          steps: [
            { id: 'r1', type: 'apiRequest', method: 'GET', url: '/x', save: [] },
            {
              id: 'a1',
              type: 'apiAssert',
              check: 'status',
              compare: 'oneOf',
              expected: '200, 204',
            },
          ],
        },
      })
      .expect(201);
  });

  it('lets a UI test call an API test and checks the reference', async () => {
    const { owner, ui, apiProject } = await setup();
    const apiTest = (
      await owner
        .post(`/api/v1/projects/${apiProject.id}/tests`)
        .send({ name: 'Create order' })
        .expect(201)
    ).body;
    const list = (await owner.get('/api/v1/api-tests').expect(200)).body.items;
    expect(list).toEqual([
      expect.objectContaining({ id: apiTest.id, name: 'Create order', projectName: 'Shop API' }),
    ]);
    const step = { id: 'k1', type: 'callApiTest', testId: apiTest.id };
    await owner
      .post(`/api/v1/projects/${ui.id}/tests`)
      .send({ name: 'Order shows up', definition: { schemaVersion: 3, steps: [step, click] } })
      .expect(201);
    const missing = await owner
      .post(`/api/v1/projects/${ui.id}/tests`)
      .send({
        name: 'Broken call',
        definition: { schemaVersion: 3, steps: [{ ...step, testId: 'nope' }] },
      })
      .expect(422);
    expect(JSON.stringify(missing.body)).toContain('API test that was not found');
    // A test of a UI project cannot be called.
    const uiTest = (
      await owner.post(`/api/v1/projects/${ui.id}/tests`).send({ name: 'A UI test' }).expect(201)
    ).body;
    await owner
      .post(`/api/v1/projects/${ui.id}/tests`)
      .send({
        name: 'Calls UI test',
        definition: { schemaVersion: 3, steps: [{ ...step, testId: uiTest.id }] },
      })
      .expect(422);
  });

  it('imports a contract suite with a schema check and a security suite that expects refusals', async () => {
    const { owner, apiProject } = await setup();
    const base = `/api/v1/projects/${apiProject.id}/openapi/import`;
    const contract = (await owner.post(base).send({ content: SPEC }).expect(200)).body;
    expect(contract).toMatchObject({ created: 1 });
    const security = (await owner.post(base).send({ content: SPEC, mode: 'security' }).expect(200))
      .body;
    // no sign-in, wrong token, missing sku, wrong type of sku, broken JSON
    expect(security.created).toBe(5);
    expect(security.suiteName).toBe('Shop security checks');
    const again = (
      await owner
        .post(base)
        .send({ content: SPEC, mode: 'security', suiteId: security.suiteId })
        .expect(200)
    ).body;
    expect(again).toMatchObject({ created: 0, unchanged: 5 });
    const tests = (await owner.get(`/api/v1/projects/${apiProject.id}/tests?limit=100`)).body.items;
    const post = tests.find((t: { name: string }) => t.name === 'POST /orders');
    const detail = (await owner.get(`/api/v1/tests/${post.id}`).expect(200)).body;
    const kinds = detail.definition.steps.map((s: { compare?: string }) => s.compare);
    expect(kinds).toContain('jsonSchema');
    expect(detail.definition.steps[0].auth).toEqual({ kind: 'bearer', token: '{{token}}' });
  });

  it('imports a Postman collection with folders and a cURL command', async () => {
    const { owner, apiProject } = await setup();
    const collection = {
      info: { name: 'Shop', schema: 'x' },
      item: [
        {
          name: 'Orders',
          item: [{ name: 'List', request: { method: 'GET', url: '{{baseUrl}}/orders' } }],
        },
        { name: 'Health', request: { method: 'GET', url: '{{baseUrl}}/health' } },
      ],
    };
    const res = (
      await owner
        .post(`/api/v1/projects/${apiProject.id}/postman/import`)
        .send({ content: JSON.stringify(collection) })
        .expect(200)
    ).body;
    expect(res).toMatchObject({ created: 2, folders: 1, suiteName: 'Shop' });
    const suites = (await owner.get(`/api/v1/projects/${apiProject.id}/suites`)).body.items;
    const orders = suites.find((s: { name: string }) => s.name === 'Orders');
    // Suites are flat: a Postman folder becomes its own top-level suite.
    expect(orders.parentId).toBeNull();
    // Importing again does not fail on the names that are taken.
    await owner
      .post(`/api/v1/projects/${apiProject.id}/postman/import`)
      .send({ content: JSON.stringify(collection) })
      .expect(200);
    const curl = (
      await owner
        .post(`/api/v1/projects/${apiProject.id}/curl/import`)
        .send({
          command: `curl -X POST https://api.test/items -H 'Content-Type: application/json' -d '{"a":1}'`,
        })
        .expect(200)
    ).body;
    expect(curl.created).toBe(1);
    await owner
      .post(`/api/v1/projects/${apiProject.id}/curl/import`)
      .send({ command: 'wget nothing' })
      .expect(422);
    await owner
      .post(`/api/v1/projects/${apiProject.id}/postman/import`)
      .send({ content: '{"nope":1}' })
      .expect(422);
  });

  it('downloads a run as JUnit XML', async () => {
    const { owner, apiProject } = await setup();
    const t = (
      await owner
        .post(`/api/v1/projects/${apiProject.id}/tests`)
        .send({
          name: 'Ping',
          definition: {
            schemaVersion: 3,
            steps: [{ id: 'r1', type: 'apiRequest', method: 'GET', url: '/ping', save: [] }],
          },
        })
        .expect(201)
    ).body;
    await owner
      .post(`/api/v1/projects/${apiProject.id}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://api.shop.test', isDefault: true })
      .expect(201);
    const run = (await owner.post(`/api/v1/tests/${t.id}/runs`).send({}).expect(201)).body;
    const res = await owner.get(`/api/v1/runs/${run.id}/report?format=junit`).expect(200);
    expect(res.headers['content-type']).toContain('application/xml');
    expect(res.headers['content-disposition']).toContain('.xml');
    expect(res.text).toContain('<testsuites name="Ping"');
  });
});
