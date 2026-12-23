import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

describe.skipIf(!hasDb)('API steps (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let worker: Server;
  const received: Record<string, unknown>[] = [];
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    worker = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        received.push(JSON.parse(data) as Record<string, unknown>);
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            record: {
              request: { method: 'GET', url: 'https://api.test/x', headers: {} },
              response: {
                status: 200,
                statusText: 'OK',
                headers: {},
                body: '{}',
                truncated: false,
              },
              durationMs: 12,
            },
            error: null,
            saved: { itemId: '7' },
          }),
        );
      });
    });
    await new Promise<void>((r) => worker.listen(0, '127.0.0.1', r));
    process.env.WORKER_URL = `http://127.0.0.1:${(worker.address() as AddressInfo).port}`;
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
    worker.close();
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

  const requestStep = {
    id: 'r1',
    type: 'apiRequest',
    method: 'GET',
    url: '/items/{{itemId}}',
    headers: [{ name: 'x-trace', value: 'on' }],
    query: [],
    auth: { kind: 'bearer', token: '{{API_TOKEN}}' },
    save: [{ variable: 'itemId', from: 'jsonPath', path: '$.id' }],
  };

  it('saves a test with API steps and reads an older test as the current format', async () => {
    const { owner, project } = await setup();
    const test = (
      await owner
        .post(`/api/v1/projects/${project.id}/tests`)
        .send({
          name: 'Items API',
          definition: {
            schemaVersion: 2,
            steps: [
              requestStep,
              { id: 'a1', type: 'apiAssert', check: 'status', compare: 'equals', expected: '200' },
            ],
          },
        })
        .expect(201)
    ).body;
    const got = (await owner.get(`/api/v1/tests/${test.id}`).expect(200)).body;
    expect(got.definition.schemaVersion).toBe(5);
    expect(got.definition.steps[1].path).toBe('');
    const old = (
      await owner
        .post(`/api/v1/projects/${project.id}/tests`)
        .send({
          name: 'Old test',
          definition: { schemaVersion: 1, steps: [{ id: 'n1', type: 'navigate', url: '/' }] },
        })
        .expect(201)
    ).body;
    expect(
      (await owner.get(`/api/v1/tests/${old.id}`).expect(200)).body.definition.schemaVersion,
    ).toBe(5);
  });

  it('rejects an API step with a body that is not a step', async () => {
    const { owner, project } = await setup();
    const res = await owner
      .post(`/api/v1/projects/${project.id}/api-requests/send`)
      .send({
        step: { id: 'x', type: 'click', target: { locators: [{ kind: 'css', value: 'a' }] } },
      })
      .expect(422);
    expect(JSON.stringify(res.body)).toContain('Send an API request step');
  });

  it('sends one request through the worker with variables, secrets and the environment', async () => {
    const { owner, project } = await setup();
    await owner
      .post(`/api/v1/projects/${project.id}/environments`)
      .send({ name: 'Local', baseUrl: 'https://api.test', isDefault: true })
      .expect(201);
    await owner
      .post(`/api/v1/projects/${project.id}/variables`)
      .send({ key: 'API_TOKEN', value: 'tok-123456', isSecret: true })
      .expect(201);
    const [env] = (await owner.get(`/api/v1/projects/${project.id}/environments`).expect(200)).body
      .items;
    await owner
      .put(`/api/v1/environments/${env.id}/headers`)
      .send({ headers: [{ name: 'X-Gate', value: 'gate-98765', isSecret: true }] })
      .expect(200);
    const res = await owner
      .post(`/api/v1/projects/${project.id}/api-requests/send`)
      .send({ step: requestStep, headers: [{ name: 'X-Feature', value: 'on' }] })
      .expect(200);
    expect(res.body.record.response.status).toBe(200);
    expect(res.body.saved).toEqual({ itemId: '7' });
    const sent = received.at(-1) as {
      baseUrl: string;
      variables: Record<string, string>;
      secrets: string[];
      headerRules: { name: string; value: string }[];
    };
    expect(sent.baseUrl).toBe('https://api.test');
    expect(sent.variables.API_TOKEN).toBe('tok-123456');
    expect(sent.secrets).toEqual(expect.arrayContaining(['tok-123456', 'gate-98765']));
    expect(sent.headerRules.map((h) => `${h.name}=${h.value}`)).toEqual([
      'X-Gate=gate-98765',
      'X-Feature=on',
    ]);
    // The answer to the browser never carries the secret.
    expect(JSON.stringify(res.body)).not.toContain('tok-123456');
  });

  it('says so in plain words when the worker cannot be reached', async () => {
    const { owner, project } = await setup();
    worker.close();
    const res = await owner
      .post(`/api/v1/projects/${project.id}/api-requests/send`)
      .send({ step: requestStep })
      .expect(502);
    expect(res.body.error.message).toMatch(/worker could not be reached/);
  });
});
