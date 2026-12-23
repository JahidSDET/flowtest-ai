import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import type { Browser, BrowserType, LaunchOptions } from '@playwright/test';

/** Returns null to allow an address, or a plain-language reason to refuse it. */
export type CheckUrl = (url: string) => Promise<string | null>;
export interface Refusal {
  /** Origin only: the rest of an address can hold secrets. */
  origin: string;
  reason: string;
}

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization']);
/** Node keeps headers as [name, value, name, value]; this drops the ones that belong to one connection. */
const forwardable = (raw: string[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2)
    if (!HOP_BY_HOP.has(raw[i]!.toLowerCase())) out.push(raw[i]!, raw[i + 1]!);
  return out;
};

/**
 * A proxy on this machine that asks the address policy before every connection.
 *
 * Request interception inside the browser is not enough: Playwright reports the first address of a request
 * but not where it is redirected, and never web sockets. Everything the browser opens passes through here,
 * whether it comes from a redirect, a popup, a frame or a worker. HTTPS stays encrypted end to end.
 */
async function startGuardProxy(checkUrl: CheckUrl, onRefused: (r: Refusal) => void) {
  const sockets = new Set<Duplex>();
  const track = <T extends Duplex>(s: T): T => {
    sockets.add(s);
    s.on('error', () => s.destroy());
    s.on('close', () => sockets.delete(s));
    return s;
  };
  const allowed = async (origin: string) => {
    const reason = await checkUrl(origin).catch(() => 'The address could not be checked.');
    if (reason) onRefused({ origin, reason });
    return !reason;
  };
  // One connection to the site per connection of the browser, so sign-ins tied to a connection keep working.
  const agents = new WeakMap<Duplex, http.Agent>();
  const agentFor = (client: Duplex) => {
    let agent = agents.get(client);
    if (!agent) {
      const made = new http.Agent({ keepAlive: true, maxSockets: 1 });
      agents.set(client, (agent = made));
      client.on('close', () => made.destroy());
    }
    return agent;
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      let url: URL;
      try {
        url = new URL(req.url ?? '');
      } catch {
        // Not a proxy request: a page asked for the proxy's own address.
        res.writeHead(400).end();
        return;
      }
      if (url.protocol !== 'http:' || !(await allowed(url.origin))) return req.socket.destroy();
      const out = http.request(
        {
          host: url.hostname.replace(/^\[|\]$/g, ''),
          port: url.port || 80,
          method: req.method ?? 'GET',
          path: `${url.pathname}${url.search}`,
          headers: forwardable(req.rawHeaders),
          agent: agentFor(req.socket),
        },
        (answer) => {
          res.writeHead(
            answer.statusCode ?? 502,
            answer.statusMessage,
            forwardable(answer.rawHeaders),
          );
          res.flushHeaders();
          answer.on('error', () => res.destroy());
          answer.pipe(res);
        },
      );
      // The browser then reports a failed request, as it does when a site is down.
      out.on('error', () => req.socket.destroy());
      res.on('close', () => out.destroy());
      req.pipe(out);
    })().catch(() => req.socket.destroy());
  });
  // Uploads and slow pages have their own limits in the runner.
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 0;

  // HTTPS and web sockets.
  server.on('connect', (req, client: Duplex, head: Buffer) => {
    track(client);
    void (async () => {
      const target = new URL(`https://${req.url ?? ''}`);
      if (!(await allowed(target.origin))) {
        client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      const site = track(
        net.connect(Number(target.port || 443), target.hostname.replace(/^\[|\]$/g, '')),
      );
      let open = false;
      site.on('connect', () => {
        open = true;
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) site.write(head);
        site.pipe(client);
        client.pipe(site);
      });
      site.on('close', () => {
        if (open) client.destroy();
        else client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
      });
      client.on('close', () => site.destroy());
    })().catch(() => client.destroy());
  });
  // WebKit asks for a plain web socket (ws://) without a tunnel. The others use the tunnel above.
  server.on('upgrade', (req, client: Duplex, head: Buffer) => {
    track(client);
    void (async () => {
      const url = new URL(req.url ?? '');
      if (!['ws:', 'http:'].includes(url.protocol)) return client.destroy();
      if (!(await allowed(`http://${url.host}`))) {
        client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      const site = track(net.connect(Number(url.port || 80), url.hostname.replace(/^\[|\]$/g, '')));
      site.on('connect', () => {
        const lines = [`${req.method ?? 'GET'} ${url.pathname}${url.search} HTTP/1.1`];
        for (let i = 0; i < req.rawHeaders.length; i += 2)
          if (!/^proxy-/i.test(req.rawHeaders[i]!))
            lines.push(`${req.rawHeaders[i]!}: ${req.rawHeaders[i + 1]!}`);
        site.write(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
        if (head.length) site.write(head);
        site.pipe(client);
        client.pipe(site);
      });
      site.on('close', () => client.destroy());
      client.on('close', () => site.destroy());
    })().catch(() => client.destroy());
  });
  server.on('connection', track);
  server.on('clientError', (_e, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close() {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}

/** Any private address: a policy that refuses it wants this browser kept off the private network. */
const PRIVATE_SAMPLE = 'http://10.0.0.1';

/**
 * Video calls (WebRTC) open connections of their own that ignore the proxy, so a page could use them to
 * reach the private network. Chromium, Edge and Firefox can be told to go through the proxy or not at all.
 */
const noDirectConnections = (type: BrowserType, o: LaunchOptions): LaunchOptions =>
  type.name() === 'firefox'
    ? {
        ...o,
        firefoxUserPrefs: { ...o.firefoxUserPrefs, 'media.peerconnection.ice.proxy_only': true },
      }
    : type.name() === 'chromium'
      ? {
          ...o,
          args: [
            ...(o.args ?? []),
            '--webrtc-ip-handling-policy=disable_non_proxied_udp',
            '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
          ],
        }
      : o;

/** WebKit has no such setting, so pages there get no video calls at all. */
function withoutVideoCalls(browser: Browser): void {
  const open = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await open(options);
    await context.addInitScript(() => {
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
        Object.defineProperty(globalThis, name, { value: undefined });
    });
    return context;
  };
}

/** Starts a browser that can only reach addresses `checkUrl` allows. Without `checkUrl` it is a normal launch. */
export async function launchGuarded(
  type: BrowserType,
  options: LaunchOptions,
  checkUrl: CheckUrl | undefined,
  onRefused: (r: Refusal) => void = () => undefined,
): Promise<Browser> {
  if (!checkUrl) return type.launch(options);
  const sealed = (await checkUrl(PRIVATE_SAMPLE).catch(() => 'unknown')) !== null;
  const proxy = await startGuardProxy(checkUrl, onRefused);
  try {
    // "<-loopback>" sends this machine's own addresses through the proxy too; browsers skip them by default.
    const browser = await type.launch({
      ...(sealed ? noDirectConnections(type, options) : options),
      proxy: { server: proxy.url, bypass: '<-loopback>' },
    });
    browser.on('disconnected', () => proxy.close());
    if (sealed && type.name() === 'webkit') withoutVideoCalls(browser);
    return browser;
  } catch (e) {
    proxy.close();
    throw e;
  }
}
