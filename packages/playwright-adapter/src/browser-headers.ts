import type { BrowserContext, CDPSession, Page, Route } from '@playwright/test';
import { patchHeaders, type rulesFor } from './headers.js';

type Rules = ReturnType<typeof rulesFor>;

const lower = (h: Record<string, string>) =>
  Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
const sameHost = (a: string, b: string) => new URL(a).host === new URL(b).host;

/**
 * Applies request header rules to a Chromium context, one network hop at a time.
 *
 * Playwright's own `route.continue({ headers })` repeats the headers on every redirect, so a token meant
 * for the tested site would follow a redirect to somebody else's server. The browser's Fetch domain
 * reports each hop separately, so the rules are asked again for every address.
 */
export class BrowserHeaders {
  /** The test's own page: attached before its first request, so every hop goes through the session. */
  private main: Page | undefined;
  /** Popups whose session is certain to see every new request. */
  private readonly ready = new Set<Page>();
  private readonly attached = new Set<Page>();

  constructor(
    private readonly context: BrowserContext,
    private readonly rules: (url: string) => Rules,
  ) {
    // Popups. Their first requests go out before this event and are handled by `route` below.
    context.on('page', (p) => {
      if (this.main) void this.attach(p).catch(() => undefined);
    });
  }

  /** Call with the test's page before it goes anywhere. */
  async start(page: Page): Promise<void> {
    await this.attach(page);
    this.main = page;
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
    const request = route.request();
    const url = request.url();
    let page: Page | null = null;
    try {
      page = request.frame().page();
    } catch {
      // A popup that is still opening, or a service worker: no page yet.
    }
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
    const location = res.headers()['location'];
    const next = res.status() >= 300 && res.status() < 400 && location;
    const target = next ? new URL(next, url).toString() : null;
    if (target && request.isNavigationRequest() && sameHost(target, url)) {
      // A redirect inside the site: navigate again, so the next hop gets the headers too.
      const headers = { ...res.headers(), 'content-type': 'text/html' };
      delete (headers as Record<string, string>)['location'];
      return route.fulfill({
        status: 200,
        headers,
        body: `<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')})</script>`,
      });
    }
    return route.fulfill({ response: res });
  }
}
