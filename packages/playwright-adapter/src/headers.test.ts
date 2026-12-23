import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { sendApiRequest } from './api.js';
import { patchHeaders, rulesFor, type HeaderRule } from './headers.js';
import { runTest } from './run.js';

const rule = (over: Partial<HeaderRule>): HeaderRule => ({
  name: 'X-Env',
  action: 'set',
  value: 'staging',
  appliesTo: 'site',
  ...over,
});

describe('rulesFor', () => {
  it('limits "site" rules to the environment host and fills variables', () => {
    const rules = [rule({ value: 'Bearer {{token}}', name: 'Authorization' })];
    const vars = { token: 'abc' };
    expect(rulesFor('https://app.test/x', 'https://app.test', rules, vars)?.set).toEqual({
      authorization: 'Bearer abc',
    });
    expect(rulesFor('https://other.test/x', 'https://app.test', rules, vars)).toBeNull();
    expect(
      rulesFor('https://other.test/x', 'https://app.test', [rule({ appliesTo: 'all' })], vars),
    ).not.toBeNull();
  });
  it('lets a later rule win and a remove undo a set', () => {
    const rules = [
      rule({ value: 'a' }),
      rule({ value: 'b' }),
      rule({ name: 'x-env', action: 'remove' }),
    ];
    const r = rulesFor('https://app.test/', 'https://app.test', rules, {})!;
    expect(r.set).toEqual({});
    expect(patchHeaders({ 'x-env': 'page', keep: '1' }, r)).toEqual({ keep: '1' });
  });
});

describe('request headers on a real server', () => {
  const seen: { path: string; headers: Record<string, string | string[] | undefined> }[] = [];
  const server = createServer((req, res) => {
    seen.push({ path: req.url ?? '', headers: req.headers });
    if (req.url === '/page') {
      res.setHeader('content-type', 'text/html');
      res.end('<h1>Hi</h1><script>fetch("/data",{headers:{"X-Page":"1"}})</script>');
    } else res.end('{}');
  });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const get: Step = {
    id: 'a',
    type: 'apiRequest',
    method: 'GET',
    url: '/data',
    headers: [],
    query: [],
    save: [],
  };

  it('adds environment headers to API steps, and the step wins', async () => {
    seen.length = 0;
    await sendApiRequest(get, {
      baseUrl: base,
      variables: { t: 'tok' },
      secrets: ['tok'],
      timeoutMs: 5000,
      headerRules: [rule({ name: 'X-Env', value: '{{t}}' }), rule({ name: 'X-Own', value: 'env' })],
    });
    expect(seen[0]?.headers['x-env']).toBe('tok');
    seen.length = 0;
    const ex = await sendApiRequest(
      { ...get, headers: [{ name: 'X-Own', value: 'step' }] } as Step as typeof get,
      {
        baseUrl: base,
        variables: {},
        secrets: ['tok'],
        timeoutMs: 5000,
        headerRules: [rule({ name: 'X-Own', value: 'env' })],
      },
    );
    expect(seen[0]?.headers['x-own']).toBe('step');
    expect(JSON.stringify(ex.record.request.headers)).not.toContain('tok');
  });

  const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
  it.skipIf(!existsSync(executablePath))(
    'adds, replaces and removes headers on browser requests',
    async () => {
      seen.length = 0;
      const out = await runTest(
        {
          test: {
            name: 't',
            definition: {
              schemaVersion: 5,
              steps: [{ id: 'n', type: 'navigate', url: '{{baseUrl}}/page' }],
            },
          },
          baseUrl: base,
          variables: {},
          secretValues: [],
          stepGroups: [],
          browser: 'chromium',
          deadline: Date.now() + 60_000,
          executablePath,
          requestHeaders: [
            rule({}),
            rule({ name: 'X-Page', action: 'remove' }),
            rule({ name: 'X-Never', appliesTo: 'site', value: 'x' }),
          ],
        },
        {
          stepFinished: async () => undefined,
          rowFinished: async () => undefined,
          isCancelled: async () => false,
        },
      );
      expect(out.status).toBe('PASSED');
      const page = seen.find((s) => s.path === '/page');
      const data = seen.find((s) => s.path === '/data');
      expect(page?.headers['x-env']).toBe('staging');
      expect(data?.headers['x-env']).toBe('staging');
      expect(data?.headers['x-page']).toBeUndefined();
    },
    60_000,
  );

  it.skipIf(!existsSync(executablePath))(
    'keeps site headers through redirects inside the site and never sends them to another host, popups included',
    async () => {
      const got: string[] = [];
      const note = (who: string, url: string | undefined, h: unknown) =>
        got.push(`${who}${url ?? ''}=${typeof h === 'string' ? h : '-'}`);
      const other = createServer((req, res) => {
        note('other', req.url, req.headers['x-env']);
        res.end('other');
      });
      await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
      const away = `http://localhost:${(other.address() as AddressInfo).port}`;
      const site = createServer((req, res) => {
        note('site', req.url, req.headers['x-env']);
        const to = { '/in': '/home', '/out': `${away}/x`, '/pin': '/end', '/pout': `${away}/p` }[
          req.url ?? ''
        ];
        if (to) res.writeHead(302, { location: to }).end();
        else {
          res.setHeader('content-type', 'text/html');
          res.end(
            '<a target="_blank" href="/pin">inside</a> <a target="_blank" href="/pout">outside</a>',
          );
        }
      });
      await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
      const link = (id: string, name: string) => ({
        id,
        type: 'click' as const,
        target: { locators: [{ kind: 'role' as const, value: 'link', name }] },
      });
      const wait = (id: string) => ({ id, type: 'navigate' as const, url: '{{baseUrl}}/in' });
      const out = await runTest(
        {
          test: {
            name: 't',
            definition: {
              schemaVersion: 5,
              steps: [
                { id: 'a', type: 'navigate', url: '{{baseUrl}}/out' },
                wait('b'),
                link('c', 'inside'),
                link('d', 'outside'),
                {
                  id: 'e',
                  type: 'apiRequest',
                  method: 'GET',
                  url: '/out',
                  headers: [],
                  query: [],
                  save: [],
                },
                ...['f', 'g', 'h', 'i', 'j'].map(wait),
              ],
            },
          },
          baseUrl: `http://127.0.0.1:${(site.address() as AddressInfo).port}`,
          variables: {},
          secretValues: [],
          stepGroups: [],
          browser: 'chromium',
          deadline: Date.now() + 60_000,
          executablePath,
          requestHeaders: [rule({})],
        },
        {
          stepFinished: async () => void (await new Promise((r) => setTimeout(r, 150))),
          rowFinished: async () => undefined,
          isCancelled: async () => false,
        },
      );
      other.close();
      site.close();
      expect(out.status).toBe('PASSED');
      // Every request to the site carries the header; none to the other host does.
      const pages = got.filter((g) => !g.includes('favicon'));
      expect(pages.filter((g) => g.startsWith('site') && !g.endsWith('=staging'))).toEqual([]);
      expect(pages.filter((g) => g.startsWith('other') && !g.endsWith('=-'))).toEqual([]);
      expect(pages).toEqual(
        expect.arrayContaining(['site/home=staging', 'site/end=staging', 'other/x=-', 'other/p=-']),
      );
    },
    60_000,
  );
});
