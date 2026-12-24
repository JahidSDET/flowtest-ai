import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HealthController } from '../src/health/health.controller.js';
import { DB_PING, HealthService } from '../src/health/health.service.js';
import { configureApp } from '../src/setup.js';

async function makeApp(ping?: () => Promise<void>) {
  const mod = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [HealthService, { provide: DB_PING, useValue: ping }],
  }).compile();
  const app = mod.createNestApplication({ bodyParser: false });
  await configureApp(app);
  await app.init();
  return app;
}

describe('operator info', () => {
  it('is public and null until set', async () => {
    const app = await makeApp(async () => {});
    delete process.env.OPERATOR_NAME;
    delete process.env.OPERATOR_EMAIL;
    expect((await request(app.getHttpServer()).get('/api/v1/health/operator')).body).toEqual({
      name: null,
      email: null,
    });
    process.env.OPERATOR_NAME = ' Acme QA ';
    process.env.OPERATOR_EMAIL = 'privacy@acme.test';
    const res = await request(app.getHttpServer()).get('/api/v1/health/operator');
    expect(res.body).toEqual({ name: 'Acme QA', email: 'privacy@acme.test' });
    delete process.env.OPERATOR_NAME;
    delete process.env.OPERATOR_EMAIL;
    await app.close();
  });
});

describe('health', () => {
  let ok: INestApplication;
  let down: INestApplication;
  beforeAll(async () => {
    ok = await makeApp(async () => {});
    down = await makeApp(async () => {
      throw new Error('db down');
    });
  });
  afterAll(async () => {
    await ok.close();
    await down.close();
  });

  it('GET /api/v1/health is ok', async () => {
    const res = await request(ok.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body.status).toBe('ok');
  });
  it('ready is 200 when the database is up', async () => {
    const res = await request(ok.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ready', checks: { database: 'up' } });
  });
  it('ready is 503 when the database is down', async () => {
    const res = await request(down.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(res.body.status).toBe('not_ready');
  });
  it('unknown routes use the shared error format', async () => {
    const res = await request(ok.getHttpServer()).get('/api/v1/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
  it('serves the OpenAPI document', async () => {
    const res = await request(ok.getHttpServer()).get('/api/v1/openapi.json').expect(200);
    expect(res.body.openapi).toMatch(/^3\.1/);
  });
});
