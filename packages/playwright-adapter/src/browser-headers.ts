import type {
  APIResponse,
  BrowserContext,
  CDPSession,
  Page,
  Request,
  Route,
} from '@playwright/test';
import { patchHeaders, type rulesFor } from './headers.js';

type Rules = ReturnType<typeof rulesFor>;

const lower = (h: Record<string, string>) =>
  Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
/** Browsers give up after about this many redirects. */
const MAX_HOPS = 20;
const sameHost = (a: string, b: string) => new URL(a).host === new URL(b).host;

/**
 * Applies request header rules to a browser context, one network hop at a time.
 *
 * Playwright's own `route.continue({ headers })` repeats the headers on every redirect, so a token meant
 * for the tested site would follow a redirect to somebody else's server. In Chromium and Edge the browser's
 * Fetch domain reports each hop separately, so the rules are asked again for every address. Firefox and
 * WebKit have no such thing: see `routeByHop`.
 */
export class BrowserHeaders {
  /** The test's own page: attached before its first request, so every hop goes through the session. */
  private main: Page | undefined;
  /** Popups whose session is certain to see every new request. */
  private readonly ready = new Set<Page>();
  private readonly attached = new Set<Page>();
  /** Firefox and WebKit: pages on their way to the next hop of a page load. */
  private readonly hops = new Map<Page, string>();
  /** Set while the test's page opens an address: ends the wait when one of the hops fails. */
  private hopFailed: ((why: string) => void) | undefined;

  constructor(
    private readonly context: BrowserContext,
    private readonly rules: (url: string) => Rules,
    private readonly chromiumBased: boolean,
    /** The address policy: a reason to refuse an address, or null. */
    private readonly refuse: (url: string) => Promise<string | null>,
  ) {
    // Popups. Their first requests go out before this event and are handled by `route` below.
    context.on('page', (p) => {
      if (this.main && this.chromiumBased) void this.attach(p).catch(() => undefined);
    });
  }

  /** Call with the test's page before it goes anywhere. */
  async start(page: Page): Promise<void> {
    if (!this.chromiumBased) return this.followHops(page);
    await this.attach(page);
    this.main = page;
  }

  /**
   * Opening an address counts as done when the last hop has loaded, as it does without header rules, and
   * fails when a later hop does. The browser itself only tells about the first one.
   */
  private followHops(page: Page): void {
    const open = page.goto.bind(page);
    page.goto = async (url, options) => {
      const until = Date.now() + (options?.timeout ?? 30_000);
      this.hops.delete(page);
      const stopped = new Promise<never>((_resolve, reject) => {
        this.hopFailed = (why) => reject(new Error(`page.goto: net::ERR_FAILED (${why})`));
      });
      stopped.catch(() => undefined);
      const load = async () => {
        let answer = await open(url, options);
        for (let next = this.hops.get(page); next; next = this.hops.get(page)) {
          this.hops.delete(page);
          const left = { ...options, timeout: Math.max(1, until - Date.now()) };
          // The page is already going there by itself; asking again would load it twice.
          await page.waitForURL((u) => u.href === next || this.hops.has(page), left);
          answer = null;
        }
        return answer;
      };
      const loading = load();
      loading.catch(() => undefined);
      try {
        return await Promise.race([loading, stopped]);
      } finally {
        this.hopFailed = undefined;
      }
    };
  }

  private async attach(page: Page): Promise<void> {
    if (this.attached.has(page)) return;
    this.attached.add(page);
    const session = await this.context.newCDPSession(page);
    session.on('Fetch.requestPaused', (e) => {
      void this.resume(session, e.requestId, e.request.url, e.request.headers);
    });
    await session.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', requestStage: 'Request' }],
    });
    // Requests already on their way when the session opened are not reported to it. Both ways of setting
    // the headers overlap for a moment, which is harmless, so none of them falls in between.
    setTimeout(() => this.ready.add(page), 500).unref();
  }

  private async resume(
    session: CDPSession,
    requestId: string,
    url: string,
    own: Record<string, string>,
  ): Promise<void> {
    try {
      const rules = /^https?:/i.test(url) ? this.rules(url) : null;
      const headers =
        rules &&
        Object.entries(patchHeaders(lower(own), rules)).map(([name, value]) => ({ name, value }));
      await session.send('Fetch.continueRequest', { requestId, ...(headers ? { headers } : {}) });
    } catch {
      // The page closed, or a filled-in value is not a legal header: the request fails instead of hanging.
      await session
        .send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
        .catch(() => undefined);
    }
  }

  /** Lets a request the address policy allowed go out. */
  async route(route: Route): Promise<void> {
    if (!this.chromiumBased) {
      try {
        return await this.routeByHop(route);
      } catch (e) {
        await this.stop(route, e instanceof Error ? e.message.split('\n')[0]! : 'failed');
        return;
      }
    }
    const request = route.request();
    const url = request.url();
    const page = pageOf(request);
    const covered =
      page !== null &&
      (page === this.main || (this.ready.has(page) && !request.isNavigationRequest()));
    const rules = covered ? null : this.rules(url);
    if (!rules) return route.continue();
    // Not covered by a session: send this one hop ourselves, and never follow a redirect with the headers on.
    const res = await route.fetch({
      headers: patchHeaders(await request.allHeaders(), rules),
      maxRedirects: 0,
    });
    const target = redirectTarget(res, url);
    // A redirect inside the site: navigate again, so the next hop gets the headers too.
    if (target && request.isNavigationRequest() && sameHost(target, url))
      return route.fulfill(goTo(target));
    return route.fulfill({ response: res });
  }

  private async stop(route: Route, why: string, code = 'failed'): Promise<void> {
    const request = route.request();
    const page = pageOf(request);
    if (page && request.isNavigationRequest() && request.frame() === page.mainFrame())
      this.hopFailed?.(why);
    await route.abort(code).catch(() => undefined);
  }

  /**
   * Firefox and WebKit. They report only the first address of a request, so every hop is sent from here and
   * the rules are asked again each time. A page load goes on as a new navigation, so the address bar, cookies
   * and relative links are those of the last hop. Anything else is followed here and answered with the last hop.
   */
  private async routeByHop(route: Route): Promise<void> {
    const request = route.request();
    const navigation = request.isNavigationRequest();
    let url = request.url();
    // A page load on another site is followed too: a sign-in service sends the browser back to the tested site.
    if (!navigation && !this.rules(url)) return route.continue();
    const own = await request.allHeaders();
    let method = request.method();
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const rules = this.rules(url);
      const headers = { ...own };
      if (hop > 0) {
        // These belong to the first address; the cookie jar fills in the right cookies.
        for (const name of ['cookie', 'host']) delete headers[name];
        if (!sameHost(url, request.url())) delete headers['authorization'];
        if (method === 'GET' || method === 'HEAD')
          for (const name of ['content-type', 'content-length']) delete headers[name];
      }
      const bodyless = method === 'GET' || method === 'HEAD';
      const res = await route.fetch({
        url,
        method,
        headers: rules ? patchHeaders(headers, rules) : headers,
        ...(bodyless ? {} : { postData: request.postDataBuffer() ?? '' }),
        maxRedirects: 0,
      });
      const target = redirectTarget(res, url);
      if (!target) {
        if (hop > 0 && !mayRead(request, url, res))
          // The browser itself would have refused this answer, because the other site does not share it.
          return route.abort('accessdenied');
        // Without a type WebKit waits forever for the page, where it would normally look at the content.
        if (navigation && !res.headers()['content-type'])
          return route.fulfill({
            response: res,
            headers: { ...res.headers(), 'content-type': await guessType(res) },
          });
        return route.fulfill({ response: res });
      }
      const why = await this.refuse(target);
      if (why) return this.stop(route, why, 'blockedbyclient');
      const keepsMethod = res.status() === 307 || res.status() === 308;
      if (!keepsMethod && method !== 'HEAD') method = 'GET';
      if (navigation && method === 'GET') {
        const page = pageOf(request);
        if (page && request.frame() === page.mainFrame()) this.hops.set(page, target);
        return route.fulfill(goTo(target));
      }
      url = target;
    }
    return this.stop(route, 'too many redirects');
  }
}

/** The page a request belongs to; null for a popup that is still opening and for a service worker. */
function pageOf(request: Request): Page | null {
  try {
    return request.frame().page();
  } catch {
    return null;
  }
}

/** Where an answer redirects to, or null. Only web addresses: anything else is left to the browser. */
function redirectTarget(res: APIResponse, from: string): string | null {
  const location = res.headers()['location'];
  if (![301, 302, 303, 307, 308].includes(res.status()) || !location) return null;
  const target = new URL(location, from);
  if (!target.hash) target.hash = new URL(from).hash;
  return /^https?:$/.test(target.protocol) ? target.toString() : null;
}

const guessType = async (res: APIResponse) =>
  (await res.text()).trimStart().startsWith('<') ? 'text/html' : 'text/plain';

/** An answer that sends the browser on. The cookies of the redirect are already in the browser's jar. */
const goTo = (target: string) => ({
  status: 200,
  headers: { 'content-type': 'text/html', 'cache-control': 'no-store' },
  body: `<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')})</script>`,
});

/** The browser's sharing rule (CORS) for scripts, which it cannot apply when a redirect was followed here. */
function mayRead(request: Request, url: string, res: APIResponse): boolean {
  if (!['fetch', 'xhr'].includes(request.resourceType())) return true;
  const page = pageOf(request) ? new URL(request.frame().url()).origin : null;
  if (new URL(url).origin === page) return true;
  const shared = res.headers()['access-control-allow-origin'];
  return shared === '*' || shared === page;
}
