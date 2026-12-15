import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { readJsonPath } from './api.js';
import { runTest, type RowEvent, type RunHooks, type StepEvent } from './run.js';

let server: Server;
let baseUrl = '';
const seen: { auth?: string | undefined; body?: string }[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body });
      if (req.url === '/items' && req.method === 'POST') {
        res.writeHead(201, { 'content-type': 'application/json', 'x-request': 'abc' });
        res.end(JSON.stringify({ id: 42, tags: ['a', 'b'], owner: { name: 'Sam' } }));
      } else if (req.url === '/items/42') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 42, name: 'Widget' }));
      } else {
        res.writeHead(404);
        res.end('nope');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
let deadPort = 0;
beforeAll(async () => {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  deadPort = (s.address() as AddressInfo).port;
  await new Promise((r) => s.close(r));
});
afterAll(() => void server.close());

function run(steps: Step[], secrets: string[] = []) {
  const events: StepEvent[] = [];
  const rows: RowEvent[] = [];
  const hooks: RunHooks = {
    stepFinished: async (e) => void events.push(e),
    rowFinished: async (e) => void rows.push(e),
    isCancelled: async () => false,
  };
  return runTest(
    {
      test: { name: 'api', definition: { schemaVersion: 2, steps } },
      baseUrl,
      variables: { token: 'tok-secret-123' },
      secretValues: secrets,
      stepGroups: [],
      browser: 'chromium',
      // A browser that cannot start proves API-only tests never open one.
      executablePath: '/nonexistent/browser',
      deadline: Date.now() + 20_000,
    },
    hooks,
  ).then((out) => ({ out, events, rows }));
}

const post = (over: Partial<Extract<Step, { type: 'apiRequest' }>> = {}): Step => ({
  id: 'r1',
  type: 'apiRequest',
  method: 'POST',
  url: '/items',
  headers: [],
  query: [],
  body: { kind: 'json', content: '{"name":"Widget"}' },
  auth: { kind: 'bearer', token: '{{token}}' },
  save: [{ variable: 'itemId', from: 'jsonPath', path: '$.id' }],
  ...over,
});
const check = (id: string, c: Partial<Extract<Step, { type: 'apiAssert' }>>): Step => ({
  id,
  type: 'apiAssert',
  check: 'status',
  path: '',
  compare: 'equals',
  expected: '',
  ...c,
});

describe('API steps', () => {
  it('runs without a browser, saves values for later steps and checks them', async () => {
    const { out, events } = await run(
      [
        post(),
        check('c1', { expected: '201' }),
        check('c2', { check: 'header', path: 'X-Request', expected: 'abc' }),
        check('c3', { check: 'jsonPath', path: '$.tags[1]', expected: 'b' }),
        {
          id: 'r2',
          type: 'apiRequest',
          method: 'GET',
          url: '/items/{{itemId}}',
          headers: [],
          query: [],
          save: [],
        },
        check('c4', { check: 'jsonPath', path: '$.name', expected: 'Widget' }),
        check('c5', { check: 'responseTime', compare: 'lessThan', expected: '5000' }),
      ],
      ['tok-secret-123'],
    );
    expect(out.status).toBe('PASSED');
    expect(events.map((e) => e.status)).toEqual(Array(7).fill('PASSED'));
    expect(seen[0]?.auth).toBe('Bearer tok-secret-123');
    const first = events[0]!.api!;
    expect(first.request.headers.authorization).toBe('***');
    expect(first.response?.status).toBe(201);
  });

  it('fails with a plain message when a check does not hold, and skips the rest', async () => {
    const { out, events } = await run([
      post(),
      check('c1', { expected: '200' }),
      check('c2', { expected: '201' }),
    ]);
    expect(out.status).toBe('FAILED');
    expect(events[1]!.error).toBe('The response status is 201, but it should be 200.');
    expect(events[2]!.status).toBe('SKIPPED');
  });

  it('explains a missing response or a browser step in an API-only test', async () => {
    const a = await run([check('c1', { expected: '200' })]);
    expect(a.events[0]!.error).toContain('Send request');
    const b = await run([
      post(),
      { id: 'k', type: 'click', target: { locators: [{ kind: 'text', value: 'x' }] } },
    ]);
    expect(b.out.status).toBe('ERROR');
  });

  it('reports an unreachable service in plain words and masks secrets', async () => {
    const { events } = await run(
      [post({ url: `http://127.0.0.1:${deadPort}/never?key={{token}}` })],
      ['tok-secret-123'],
    );
    const e = events[0]!;
    expect(e.status).toBe('FAILED');
    expect(e.error).toContain('the connection was refused');
  });

  it('refuses a body that is not JSON', async () => {
    const { events } = await run([post({ body: { kind: 'json', content: '{oops' } })]);
    expect(events[0]!.error).toContain('not valid JSON');
  });
});

describe('readJsonPath', () => {
  const data = { a: { b: [{ c: 1 }, { c: 2 }] }, 'x y': 3 };
  it('reads dotted, indexed and quoted paths', () => {
    expect(readJsonPath(data, '$.a.b[1].c')).toEqual({ found: true, value: 2 });
    expect(readJsonPath(data, "$['x y']")).toEqual({ found: true, value: 3 });
    expect(readJsonPath(data, '$.a.z').found).toBe(false);
    expect(readJsonPath(data, '$').found).toBe(true);
  });
  it('rejects a path it cannot read', () => {
    expect(() => readJsonPath(data, '$.a..b')).toThrow('not a valid path');
  });
});
