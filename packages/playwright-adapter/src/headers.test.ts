import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { sendApiRequest } from './api.js';
import { patchHeaders, rulesFor, type HeaderRule } from './headers.js';
import { runTest } from './run.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';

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
      res.end(
        '<h1>Hi</h1><script>fetch("/data",{headers:{"X-Page":"1"}}).then(()=>document.body.append("sent"))</script>',
      );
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

  it.skipIf(noBrowser).each(testBrowsers)(
    'adds, replaces and removes headers on browser requests: %s',
    async (browser) => {
      seen.length = 0;
      const out = await runTest(
        {
          test: {
            name: 't',
            definition: {
              schemaVersion: 5,
              steps: [
                { id: 'n', type: 'navigate', url: '{{baseUrl}}/page' },
                // The page's own request goes out after the load: do not close the browser before it.
                {
                  id: 's',
                  type: 'assertVisible',
                  target: { locators: [{ kind: 'text', value: 'sent' }] },
                },
              ],
            },
          },
          baseUrl: base,
          variables: {},
          secretValues: [],
          stepGroups: [],
          browser,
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

  it.skipIf(noBrowser).each(testBrowsers)(
    'keeps site headers through redirects inside the site and never sends them to another host, popups included: %s',
    async (browser) => {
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
          browser,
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

  it.skipIf(noBrowser).each(testBrowsers)(
    'follows sign-in round trips, posted forms and script requests hop by hop: %s',
    async (browser) => {
      const got: string[] = [];
      const body = async (req: IncomingMessage) => {
        let b = '';
        for await (const d of req) b += String(d);
        return b;
      };
      const serve = (who: string, answer: (path: string, res: ServerResponse) => void) =>
        createServer((req, res) => {
          void body(req).then((b) => {
            const path = req.url ?? '';
            if (path !== '/favicon.ico')
              got.push(
                [who, req.method, path, b, req.headers['x-env'] ?? '-', req.headers.cookie ?? '-']
                  .join(' ')
                  .replace(/ +/g, ' '),
              );
            answer(path, res);
          });
        });
      let away = '';
      let home = '';
      const go = (res: ServerResponse, status: number, location: string, cookie?: string) =>
        res.writeHead(status, { location, ...(cookie ? { 'set-cookie': cookie } : {}) }).end();
      const other = serve('other', (path, res) => {
        if (path === '/login') go(res, 302, `${home}/back`);
        else if (path === '/shared')
          res.writeHead(200, { 'access-control-allow-origin': '*' }).end('shared');
        else res.end('closed');
      });
      const site = serve('site', (path, res) => {
        if (path === '/start') go(res, 302, '/middle', 'step=1');
        else if (path === '/middle') go(res, 302, `${away}/login`);
        else if (path === '/api') go(res, 302, '/api/');
        else if (path === '/api/') res.end('data');
        else if (path === '/to-shared') go(res, 302, `${away}/shared`);
        else if (path === '/to-closed') go(res, 302, `${away}/closed`);
        else if (path === '/form') go(res, 303, '/thanks');
        else if (path === '/keep') go(res, 307, '/kept');
        else if (path === '/kept') res.end('kept');
        else {
          res.setHeader('content-type', 'text/html');
          res.end(`<title>${path}</title><h1>Page ${path}</h1>
            <form method="post" action="/form"><input name="a" value="1"><button>Send</button></form>
            <p id="out"></p><script>
            if (location.pathname === '/back') (async () => {
              const get = (u, o) => fetch(u, o).then((r) => r.text(), () => 'refused');
              const all = [await get('/api'), await get('/to-shared'), await get('/to-closed'),
                await get('/keep', { method: 'POST', body: 'b' })];
              document.getElementById('out').textContent = all.join(',');
            })();
            </script>`);
        }
      });
      for (const s of [other, site])
        await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
      away = `http://localhost:${(other.address() as AddressInfo).port}`;
      home = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
      const errors: string[] = [];
      const run = (steps: object[], checkUrl?: (u: string) => Promise<string | null>) =>
        runTest(
          {
            test: { name: 't', definition: { schemaVersion: 5, steps: steps as Step[] } },
            baseUrl: home,
            variables: {},
            secretValues: [],
            stepGroups: [],
            browser,
            stepTimeoutMs: 8000,
            deadline: Date.now() + 60_000,
            executablePath,
            requestHeaders: [rule({})],
            ...(checkUrl ? { checkUrl } : {}),
          },
          {
            stepFinished: async (e) => void (e.error && errors.push(e.error)),
            rowFinished: async () => undefined,
            isCancelled: async () => false,
          },
        );
      const css = (value: string) => ({ locators: [{ kind: 'css', value }] });
      const out = await run([
        { id: 'a', type: 'navigate', url: '{{baseUrl}}/start' },
        { id: 'b', type: 'assertUrl', match: 'equals', url: '{{baseUrl}}/back' },
        {
          id: 'c',
          type: 'assertText',
          target: css('#out'),
          match: 'equals',
          text: 'data,shared,refused,kept',
        },
        {
          id: 'd',
          type: 'click',
          target: { locators: [{ kind: 'role', value: 'button', name: 'Send' }] },
        },
        { id: 'e', type: 'assertVisible', target: css('h1:text("Page /thanks")') },
      ]);
      expect(errors).toEqual([]);
      expect(out.status).toBe('PASSED');
      const plain = got.map((g) => g.replace(/ (-|step=1)$/, ''));
      expect(plain).toEqual([
        'site GET /start staging',
        'site GET /middle staging',
        'other GET /login -',
        'site GET /back staging',
        'site GET /api staging',
        'site GET /api/ staging',
        'site GET /to-shared staging',
        'other GET /shared -',
        'site GET /to-closed staging',
        'other GET /closed -',
        'site POST /keep b staging',
        'site POST /kept b staging',
        'site POST /form a=1 staging',
        'site GET /thanks staging',
      ]);
      // Cookies set on the way arrive, and never at the other site.
      expect(got[1]).toMatch(/step=1$/);
      expect(got.filter((g) => g.startsWith('other') && g.includes('step='))).toEqual([]);

      // The address policy is asked for every hop as well.
      got.length = 0;
      const blocked = await run(
        [{ id: 'a', type: 'navigate', url: '{{baseUrl}}/start' }],
        async (u) => (new URL(u).hostname === 'localhost' ? 'That address is private.' : null),
      );
      expect(blocked.status).toBe('FAILED');
      expect(errors.at(-1)).toContain('which is not allowed. That address is private.');
      expect(got.filter((g) => g.startsWith('other'))).toEqual([]);
      other.close();
      site.close();
    },
    90_000,
  );
});
