import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StepSchema, type Step } from '@flowtest/test-format';
import { fetchApiToken, sendApiRequest, type TokenCache } from './api.js';

let server: Server;
let base = '';
let tokenCalls = 0;
const grants: string[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/token') {
        tokenCalls++;
        grants.push(`${req.headers.authorization ?? ''}|${body}`);
        const ok =
          req.headers.authorization === `Basic ${Buffer.from('id1:s3cret').toString('base64')}`;
        res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify(
            ok ? { access_token: 'tok-123', expires_in: 60 } : { error: 'invalid_client' },
          ),
        );
      } else if (req.url === '/old') {
        res.writeHead(302, { location: '/new' });
        res.end();
      } else if (req.url === '/slow') {
        setTimeout(() => res.end('late'), 3000);
      } else {
        res.writeHead(200, { allow: 'GET,OPTIONS' });
        res.end(req.method === 'OPTIONS' ? '' : 'hello');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

type Req = Extract<Step, { type: 'apiRequest' }>;
const req = (patch: Partial<Req>): Req =>
  StepSchema.parse({ id: 'a', type: 'apiRequest', url: '/x', ...patch }) as Req;
const opts = (vars: Record<string, string> = {}) => ({
  baseUrl: base,
  variables: vars,
  secrets: [] as string[],
  timeoutMs: 15_000,
});

describe('API step options', () => {
  it('sends OPTIONS and reports the size', async () => {
    const ex = await sendApiRequest(req({ method: 'OPTIONS' }), opts());
    expect(ex.status).toBe(200);
    expect(ex.record.response?.headers['allow']).toBe('GET,OPTIONS');
    expect(ex.record.response?.sizeBytes).toBe(0);
  });
  it('follows redirects by default and keeps them when switched off', async () => {
    expect((await sendApiRequest(req({ url: '/old' }), opts())).status).toBe(200);
    expect(
      (await sendApiRequest(req({ url: '/old', followRedirects: false }), opts())).status,
    ).toBe(302);
  });
  it('uses the step timeout instead of the run timeout', async () => {
    await expect(
      sendApiRequest(req({ url: '/slow', timeoutSeconds: 1 }), { ...opts(), timeoutMs: 30_000 }),
    ).rejects.toThrow(/within 1 seconds/);
  });
  it('never waits past the time left in the run', async () => {
    await expect(
      sendApiRequest(req({ url: '/slow', timeoutSeconds: 120 }), { ...opts(), maxTimeoutMs: 200 }),
    ).rejects.toThrow(/failed: no answer/);
  });
  it('keeps no body when asked, but size and checks still work', async () => {
    const ex = await sendApiRequest(req({}), { ...opts(), storeBody: false });
    expect(ex.bodyText).toBe('hello');
    expect(ex.record.response).toMatchObject({ body: '', sizeBytes: 5, bodyOmitted: true });
  });
  it('rejects a timeout over 120 seconds', () => {
    expect(
      StepSchema.safeParse({ id: 'a', type: 'apiRequest', url: '/x', timeoutSeconds: 121 }).success,
    ).toBe(false);
  });
});

describe('Get a token step', () => {
  const step = (patch: object = {}) =>
    StepSchema.parse({
      id: 't',
      type: 'apiToken',
      tokenUrl: '/token',
      clientId: '{{ID}}',
      clientSecret: '{{SECRET}}',
      scope: 'read write',
      ...patch,
    }) as Extract<Step, { type: 'apiToken' }>;
  const vars = { ID: 'id1', SECRET: 's3cret' };

  it('gets a token with client credentials, hides it and reuses it', async () => {
    const cache: TokenCache = new Map();
    const before = tokenCalls;
    const first = await fetchApiToken(step(), { ...opts(vars), secrets: ['s3cret'], cache });
    expect(first.token).toBe('tok-123');
    expect(first.cached).toBe(false);
    expect(first.record.response?.body).toBe('');
    expect(JSON.stringify(first.record)).not.toContain('tok-123');
    expect(JSON.stringify(first.record)).not.toContain('s3cret');
    expect(grants.at(-1)).toContain('grant_type=client_credentials');
    expect(grants.at(-1)).toContain('scope=read+write');
    const again = await fetchApiToken(step(), { ...opts(vars), cache });
    expect(again.cached).toBe(true);
    expect(tokenCalls - before).toBe(1);
  });
  it('sends the user for the password grant', async () => {
    await fetchApiToken(step({ grant: 'password', username: 'sam', password: 'pw' }), {
      ...opts(vars),
      cache: new Map(),
    });
    expect(grants.at(-1)).toContain('grant_type=password');
    expect(grants.at(-1)).toContain('username=sam');
  });
  it('does not reuse a token for a different password', async () => {
    const cache: TokenCache = new Map();
    const before = tokenCalls;
    for (const password of ['right', 'wrong'])
      await fetchApiToken(step({ grant: 'password', username: 'sam', password }), {
        ...opts(vars),
        cache,
      });
    expect(tokenCalls - before).toBe(2);
  });
  it('explains a refused sign-in', async () => {
    await expect(
      fetchApiToken(step(), { ...opts({ ID: 'id1', SECRET: 'wrong' }), cache: new Map() }),
    ).rejects.toThrow(/answered 401.*client id and secret/);
  });
});
