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

const SPEC = (extra = '') => `
openapi: 3.0.3
info: { title: Pets, version: '1' }
paths:
  /pets/{petId}:
    get:
      parameters:
        - { name: petId, in: path, required: true, schema: { type: integer } }
      responses:
        '200':
          content:
            application/json:
              schema: { type: object, required: [id] }
  /pets:
    get:
      responses: { '200': { description: ok } }
${extra}`;

describe.skipIf(!hasDb)('OpenAPI import (needs DATABASE_URL)', () => {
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
    const project = (await owner.get('/api/v1/projects').expect(200)).body.items[0];
    return { owner, project };
  }

  it('previews, imports a suite with a test per operation, and imports again without duplicates', async () => {
    const { owner, project } = await setup();
    const url = `/api/v1/projects/${project.id}/openapi`;
    const pre = (await owner.post(`${url}/preview`).send({ content: SPEC() }).expect(200)).body;
    expect(pre.operations.map((o: { key: string }) => o.key)).toEqual([
      'GET /pets/{petId}',
      'GET /pets',
    ]);
    expect(pre.operations.every((o: { state: string }) => o.state === 'new')).toBe(true);

    const first = (await owner.post(`${url}/import`).send({ content: SPEC() }).expect(200)).body;
    expect(first).toMatchObject({ created: 2, updated: 0, unchanged: 0, suiteName: 'Pets' });
    const tests = (
      await owner.get(`/api/v1/projects/${project.id}/tests?suiteId=${first.suiteId}`).expect(200)
    ).body.items;
    expect(tests.map((t: { name: string }) => t.name).sort()).toEqual([
      'GET /pets',
      'GET /pets/{petId}',
    ]);
    const detail = (
      await owner
        .get(
          `/api/v1/tests/${tests.find((t: { name: string }) => t.name === 'GET /pets/{petId}').id}`,
        )
        .expect(200)
    ).body;
    expect(detail.definition.steps[0]).toMatchObject({
      type: 'apiRequest',
      url: '{{baseUrl}}/pets/1',
    });
    expect(detail.definition.steps.at(-2)).toMatchObject({ check: 'jsonPath', path: '$.id' });
    // The last check is the contract: the whole answer against the described schema.
    expect(detail.definition.steps.at(-1)).toMatchObject({ compare: 'jsonSchema', path: '' });

    const again = (
      await owner
        .post(`${url}/import`)
        .send({ content: SPEC(), suiteId: first.suiteId })
        .expect(200)
    ).body;
    expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
  });

  it('re-import updates untouched tests, keeps edited ones and lists removed operations', async () => {
    const { owner, project } = await setup();
    const url = `/api/v1/projects/${project.id}/openapi`;
    const first = (await owner.post(`${url}/import`).send({ content: SPEC() }).expect(200)).body;
    const list = (
      await owner.get(`/api/v1/projects/${project.id}/tests?suiteId=${first.suiteId}`).expect(200)
    ).body.items as { id: string; name: string; currentVersion: number }[];
    // A person edits the "GET /pets" test.
    const pets = list.find((t) => t.name === 'GET /pets')!;
    const cur = (await owner.get(`/api/v1/tests/${pets.id}`).expect(200)).body;
    await owner
      .post(`/api/v1/tests/${pets.id}/versions`)
      .send({
        definition: {
          ...cur.definition,
          steps: [
            ...cur.definition.steps,
            { id: 'x1', type: 'setVariable', name: 'a', value: 'b' },
          ],
        },
        note: 'my tweak',
        baseVersion: cur.currentVersion,
      })
      .expect(201);
    // The API changed: both operations get a new required query value; a new one appears.
    const changed = SPEC('  /owners:\n    get:\n      responses: { "200": { description: ok } }\n')
      .replace(
        '/pets:\n    get:',
        '/pets:\n    get:\n      parameters: [{ name: q, in: query, required: true, schema: { type: string } }]',
      )
      .replace(
        '- { name: petId, in: path, required: true, schema: { type: integer } }',
        '- { name: petId, in: path, required: true, schema: { type: integer, example: 9 } }',
      );
    const pre = (
      await owner
        .post(`${url}/preview`)
        .send({ content: changed, suiteId: first.suiteId })
        .expect(200)
    ).body;
    const states = Object.fromEntries(
      pre.operations.map((o: { key: string; state: string }) => [o.key, o.state]),
    );
    expect(states).toEqual({
      'GET /pets/{petId}': 'changed',
      'GET /pets': 'edited',
      'GET /owners': 'new',
    });
    const res = (
      await owner
        .post(`${url}/import`)
        .send({ content: changed, suiteId: first.suiteId })
        .expect(200)
    ).body;
    expect(res).toMatchObject({
      created: 1,
      updated: 1,
      unchanged: 0,
      kept: ['GET /pets'],
      removed: [],
    });
    // The edited test still has my step.
    const after = (await owner.get(`/api/v1/tests/${pets.id}`).expect(200)).body;
    expect(after.definition.steps.at(-1).id).toBe('x1');

    const smaller = SPEC().replace(
      "  /pets:\n    get:\n      responses: { '200': { description: ok } }\n",
      '',
    );
    const gone = (
      await owner
        .post(`${url}/preview`)
        .send({ content: smaller, suiteId: first.suiteId })
        .expect(200)
    ).body;
    expect(gone.removed.sort()).toEqual(['GET /owners', 'GET /pets']);
  });

  it('explains a bad file, and blocks private addresses for imports from a web address', async () => {
    const { owner, project } = await setup();
    const url = `/api/v1/projects/${project.id}/openapi`;
    const bad = await owner.post(`${url}/preview`).send({ content: '{"hello": 1}' }).expect(422);
    expect(bad.body.error.message).toMatch(/not an OpenAPI 3 or Swagger 2/);
    await owner.post(`${url}/preview`).send({}).expect(422);
    const priv = await owner
      .post(`${url}/preview`)
      .send({ url: 'http://127.0.0.1:9/openapi.json' })
      .expect(422);
    expect(priv.body.error.message).toMatch(/private network/);
  });
});
