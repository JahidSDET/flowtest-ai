import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createTcp, type AddressInfo } from 'node:net';
import { createSocket } from 'node:dgram';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { browserLaunch } from './browsers.js';
import { launchGuarded } from './guarded-browser.js';
import { startLive } from './live.js';
import { lookAtPage } from './look.js';
import { runTest, type RowEvent } from './run.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';

/** The tested site is on 127.0.0.1; the "private" one is the same machine under the name localhost. */
describe.skipIf(noBrowser).each(testBrowsers)(
  'a browser that asks the address policy: %s',
  (browser) => {
    let site: Server, secret: Server;
    let base = '';
    let priv = '';
    const reached: string[] = [];
    const posted: string[] = [];
    const listen = async (h: RequestListener) => {
      const s = createServer(h);
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      return s;
    };
    const checkUrl = async (u: string) =>
      new URL(u).hostname === 'localhost' ? 'That address is on a private network.' : null;

    beforeAll(async () => {
      secret = await listen((req, res) => {
        reached.push(req.url ?? '');
        res.setHeader('access-control-allow-origin', '*');
        res.end('secret');
      });
      secret.on('upgrade', (_req, s) => {
        reached.push('websocket');
        s.destroy();
      });
      priv = `http://localhost:${String((secret.address() as AddressInfo).port)}`;
      site = await listen((req, res) => {
        const path = req.url ?? '/';
        if (path.startsWith('/to/')) {
          res.writeHead(302, { location: `${priv}/${path.slice(4)}` }).end();
        } else if (path === '/hop') {
          res.writeHead(302, { location: '/to/second-hop' }).end();
        } else if (path === '/worker.js') {
          res.setHeader('content-type', 'text/javascript');
          res.end('fetch("/to/worker").catch(() => {})');
        } else if (path === '/echo') {
          let body = '';
          req.on('data', (d) => (body += String(d)));
          req.on('end', () => {
            posted.push(`${body} ${req.headers.cookie ?? ''}`);
            res.end('ok');
          });
        } else {
          res.writeHead(200, [
            ['content-type', 'text/html'],
            ['set-cookie', 'a=1'],
            ['set-cookie', 'b=2'],
          ] as never);
          res.end(
            path === '/all'
              ? `<h1>Hello</h1><a href="/to/popup" target="_blank">open</a>
               <img src="/to/image"><iframe src="/to/frame"></iframe><script>
               fetch('/to/fetch').catch(() => {});
               fetch('${priv}/direct').catch(() => {});
               new Worker('/worker.js');
               new WebSocket('${priv.replace('http', 'ws')}/ws');
               fetch('/echo', { method: 'POST', body: 'hi' });
               </script>`
              : '<h1>Hello</h1>',
          );
        }
      });
      base = `http://127.0.0.1:${String((site.address() as AddressInfo).port)}`;
    });
    afterAll(() => {
      site.close();
      secret.close();
    });
    beforeEach(() => void (reached.length = posted.length = 0));

    const run = async (steps: object[], guard: typeof checkUrl = checkUrl) => {
      const rows: RowEvent[] = [];
      const out = await runTest(
        {
          test: { name: 't', definition: { schemaVersion: 5, steps: steps as Step[] } },
          baseUrl: base,
          checkUrl: guard,
          variables: {},
          secretValues: [],
          stepGroups: [],
          browser,
          stepTimeoutMs: 5000,
          deadline: Date.now() + 60_000,
          executablePath,
        },
        {
          // Popups load on their own time: leave them a moment before the next step.
          stepFinished: async () => void (await new Promise((r) => setTimeout(r, 300))),
          rowFinished: async (e) => void rows.push(e),
          isCancelled: async () => false,
        },
      );
      return { ...out, row: rows[0]! };
    };
    const open = (path: string) => ({ id: 'n', type: 'navigate', url: `{{baseUrl}}${path}` });

    it('refuses a page that redirects to a blocked address, also after a second hop, and says why', async () => {
      for (const path of ['/to/page', '/hop']) {
        const out = await run([open(path)]);
        expect(out.status).toBe('FAILED');
        expect(out.row.error).toContain(
          'which is not allowed. That address is on a private network.',
        );
        expect(out.row.logs.some((l) => l.text.startsWith(`Blocked: ${priv}`))).toBe(true);
      }
      expect(reached).toEqual([]);
    }, 60_000);

    it('refuses a blocked address that a test opens itself, and says why', async () => {
      const out = await run([{ id: 'n', type: 'navigate', url: `${priv}/secret` }]);
      expect(out.status).toBe('FAILED');
      expect(out.row.error).toContain(
        'which is not allowed. That address is on a private network.',
      );
      expect(reached).toEqual([]);
    }, 60_000);

    it('refuses popups, frames, images, fetches, workers and web sockets, and leaves the page working', async () => {
      const heading = { locators: [{ kind: 'role', value: 'heading', name: 'Hello' }] };
      const steps = [
        open('/all'),
        {
          id: 'c',
          type: 'click',
          target: { locators: [{ kind: 'role', value: 'link', name: 'open' }] },
        },
        { id: 'v', type: 'assertVisible', target: heading },
        { id: 'w', type: 'apiRequest', method: 'GET', url: '/', headers: [], query: [], save: [] },
        { ...open('/plain'), id: 'n2' },
        { id: 'v2', type: 'assertVisible', target: heading },
      ];
      const out = await run(steps);
      expect(out.status).toBe('PASSED');
      expect(reached).toEqual([]);
      expect(posted).toEqual(['hi a=1; b=2']);
      // With a policy that allows everything they are all reached, so the test proves the guard and not a broken page.
      await run(steps, async () => null);
      expect(reached).toEqual(
        expect.arrayContaining([
          '/popup',
          '/worker',
          '/image',
          '/frame',
          '/fetch',
          '/direct',
          'websocket',
        ]),
      );
    }, 60_000);

    it('gives video calls no way around the policy when private addresses are refused', async () => {
      const calls: string[] = [];
      const tcp = createTcp((c) => {
        calls.push('tcp');
        c.destroy();
      });
      await new Promise<void>((r) => tcp.listen(0, '0.0.0.0', r));
      const udp = createSocket('udp4');
      udp.on('message', () => calls.push('udp'));
      await new Promise<void>((r) => udp.bind(0, '0.0.0.0', r));
      const relay = `127.0.0.2:${String((tcp.address() as AddressInfo).port)}`;
      const stun = `127.0.0.2:${String(udp.address().port)}`;
      const call = async (policy: typeof checkUrl) => {
        const { type, options } = browserLaunch(browser, executablePath);
        const b = await launchGuarded(type, options, policy);
        const page = await (await b.newContext()).newPage();
        await page.goto(`${base}/plain`);
        await page.evaluate(
          async ([turn, udpServer]) => {
            if (!globalThis.RTCPeerConnection) return;
            const c = new RTCPeerConnection({
              iceServers: [
                { urls: `turn:${turn!}?transport=tcp`, username: 'a', credential: 'b' },
                { urls: `stun:${udpServer!}` },
              ],
            });
            c.createDataChannel('x');
            await c.setLocalDescription(await c.createOffer());
            await new Promise((r) => setTimeout(r, 2000));
          },
          [relay, stun],
        );
        await b.close();
      };
      await call(async (u) => (new URL(u).hostname === '127.0.0.1' ? null : 'private'));
      expect(calls).toEqual([]);
      // Without that rule video calls work as usual, so sites that use them can be tested.
      await call(async () => null);
      expect(calls).toEqual(expect.arrayContaining(['tcp']));
      tcp.close();
      udp.close();
    }, 60_000);

    it('guards "Look at page" and the live recorder too', async () => {
      const viewport = { width: 800, height: 600 };
      const ok = async (u: string) => (await checkUrl(u)) === null;
      await expect(
        lookAtPage({ url: `${base}/hop`, viewport, executablePath, checkUrl: ok }),
      ).rejects.toThrow(/not allowed/);
      await lookAtPage({ url: `${base}/all`, viewport, executablePath, checkUrl: ok });
      const live = await startLive({
        startUrl: `${base}/all`,
        viewport,
        executablePath,
        checkUrl,
        injectScript: '',
        onStep: () => undefined,
        onFrame: () => undefined,
        onInfo: () => undefined,
        onClose: () => undefined,
      });
      await live.input({ kind: 'navigate', url: `${base}/hop` }).catch(() => undefined);
      await live.close();
      expect(reached).toEqual([]);
    }, 60_000);
  },
);
