import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { phoneOptions } from './browsers.js';
import { launchGuarded } from './guarded-browser.js';

/** What the person does in the streamed browser. Coordinates are in page pixels. */
export type LiveInput =
  | { kind: 'click'; x: number; y: number; double?: boolean }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'scroll'; x: number; y: number; dx: number; dy: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; key: string }
  | { kind: 'navigate'; url: string }
  | { kind: 'back' }
  | { kind: 'reload' }
  | { kind: 'pick'; mode: 'visible' | 'text' }
  | { kind: 'cancelPick' };

export type LiveOptions = {
  startUrl: string;
  viewport: { width: number; height: number };
  /** Act as this phone (a Playwright device name). `viewport` must then be the phone's own. */
  phone?: string;
  executablePath?: string;
  headless?: boolean;
  /** The page script from @flowtest/recorder-core that reports clicks and typing as steps. */
  injectScript: string;
  /** Only these hosts may be opened. Empty or missing means any host. */
  allowedHosts?: string[];
  /** Asked before every connection of the browser, redirects included. Null allows it. */
  checkUrl?: (url: string) => Promise<string | null>;
  /** A step the person just recorded. `capture` takes a screenshot of the page as it is now. */
  onStep: (step: Record<string, unknown>, capture: () => Promise<Buffer | null>) => void;
  /** A new picture of the page (JPEG), at most about ten a second. */
  onFrame: (jpeg: Buffer) => void;
  onInfo: (info: { url: string; title: string }) => void;
  /** The browser went away, for example because it crashed. */
  onClose: () => void;
};

export type LiveHandle = {
  input(i: LiveInput): Promise<void>;
  /** A picture of the page right now. */
  snapshot(): Promise<Buffer | null>;
  close(): Promise<void>;
};

const FRAME_GAP_MS = 100;

export const hostAllowed = (url: string, allowed: string[] | undefined): boolean => {
  if (!allowed || allowed.length === 0) return true;
  try {
    const u = new URL(url);
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') return true;
    return allowed.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
};

/** Opens a browser the worker streams to the app. Chromium only. */
export async function startLive(opts: LiveOptions): Promise<LiveHandle> {
  if (!/^https?:\/\//i.test(opts.startUrl)) {
    throw new Error('Enter a full web address that starts with http:// or https://.');
  }
  if (!hostAllowed(opts.startUrl, opts.allowedHosts)) {
    throw new Error(
      'This install only lets the recorder open its allowed sites. Ask an admin to add this one.',
    );
  }
  const browser: Browser = await launchGuarded(
    chromium,
    {
      headless: opts.headless ?? true,
      ...(opts.executablePath ? { executablePath: opts.executablePath } : {}),
    },
    opts.checkUrl,
  );
  let closed = false;
  const shut = () => {
    if (closed) return;
    closed = true;
    opts.onClose();
  };
  browser.on('disconnected', shut);
  let context: BrowserContext;
  let page: Page;
  let cdp: CDPSession;
  try {
    context = await browser.newContext({
      viewport: opts.viewport,
      ...(opts.phone ? phoneOptions(opts.phone) : {}),
      acceptDownloads: false,
    });
    await context.addInitScript(opts.injectScript);
    if (opts.allowedHosts && opts.allowedHosts.length > 0) {
      const allowed = opts.allowedHosts;
      await context.route('**/*', (route) => {
        const req = route.request();
        if (req.isNavigationRequest() && !hostAllowed(req.url(), allowed)) return route.abort();
        return route.continue();
      });
    }
    page = await context.newPage();
    // Links that open a new tab load in the same one, because only one picture is streamed.
    context.on('page', (p) => {
      if (p === page) return;
      p.on('domcontentloaded', () => {
        const url = p.url();
        void p.close().then(() => page.goto(url).catch(() => undefined));
      });
    });
    const capture = async () => page.screenshot({ type: 'jpeg', quality: 60 }).catch(() => null);
    await context.exposeBinding('__flowtestStep', (source, json: string) => {
      if (source.page !== page || source.frame !== page.mainFrame()) return;
      try {
        const step = JSON.parse(json) as Record<string, unknown>;
        opts.onStep(step, capture);
      } catch {
        /* a malformed message from the page is ignored */
      }
    });
    cdp = await context.newCDPSession(page);
    let last = 0;
    let waiting: Buffer | null = null;
    let timer: NodeJS.Timeout | undefined;
    cdp.on('Page.screencastFrame', (f) => {
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
      const jpeg = Buffer.from(f.data, 'base64');
      const wait = last + FRAME_GAP_MS - Date.now();
      if (wait <= 0) {
        last = Date.now();
        opts.onFrame(jpeg);
      } else {
        waiting = jpeg; // keep only the newest picture
        timer ??= setTimeout(() => {
          timer = undefined;
          if (waiting && !closed) {
            last = Date.now();
            opts.onFrame(waiting);
          }
          waiting = null;
        }, wait);
      }
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 55,
      maxWidth: opts.viewport.width,
      maxHeight: opts.viewport.height,
      everyNthFrame: 1,
    });
    const sendInfo = async () =>
      opts.onInfo({ url: page.url(), title: await page.title().catch(() => '') });
    page.on('framenavigated', (f) => {
      if (f !== page.mainFrame()) return;
      // A redirect can leave the allowed sites without a new navigation request.
      if (/^https?:/i.test(f.url()) && !hostAllowed(f.url(), opts.allowedHosts))
        void page.goto('about:blank').catch(() => undefined);
      void sendInfo();
    });
    page.on('load', () => void sendInfo());
    // The first step is opening the start page, like the extension does.
    opts.onStep({ type: 'navigate', url: opts.startUrl }, capture);
    await page.goto(opts.startUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {
      throw new Error(
        'That page did not open. Check the address and that the worker can reach it.',
      );
    });
    await sendInfo();
  } catch (e) {
    await browser.close().catch(() => undefined);
    throw e;
  }

  const keyName = (k: string) =>
    k.length === 1 || /^(F\d+|[A-Z][a-z]+(?:[A-Z][a-z]+)*)$/.test(k) ? k : null;
  /** A phone shows a page that is not made for phones zoomed out, so a spot in the picture is further away on the page. */
  const onPage = async (at: { x: number; y: number }): Promise<[number, number]> => {
    const wide = opts.phone ? await page.evaluate(() => innerWidth).catch(() => 0) : 0;
    const zoom = wide ? wide / opts.viewport.width : 1;
    return [at.x * zoom, at.y * zoom];
  };
  return {
    async input(i) {
      if (closed) return;
      switch (i.kind) {
        case 'click':
          if (i.double) await page.mouse.dblclick(...(await onPage(i)));
          else await page.mouse.click(...(await onPage(i)));
          break;
        case 'move':
          await page.mouse.move(...(await onPage(i)));
          break;
        case 'scroll':
          await page.mouse.move(...(await onPage(i)));
          await page.mouse.wheel(i.dx, i.dy);
          break;
        case 'type':
          await page.keyboard.type(i.text.slice(0, 500));
          break;
        case 'key': {
          const k = keyName(i.key);
          if (k) await page.keyboard.press(k);
          break;
        }
        case 'navigate': {
          if (!/^https?:\/\//i.test(i.url) || !hostAllowed(i.url, opts.allowedHosts)) {
            throw new Error(
              'That address cannot be opened here. Use a full web address like https://example.com.',
            );
          }
          opts.onStep({ type: 'navigate', url: i.url }, async () => null);
          await page
            .goto(i.url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
            .catch(() => undefined);
          break;
        }
        case 'back':
          await page.goBack({ timeout: 10_000 }).catch(() => undefined);
          break;
        case 'reload':
          await page.reload({ timeout: 15_000 }).catch(() => undefined);
          break;
        case 'pick':
          // The page script is ours; the mode is one of two fixed words.
          await page.evaluate(`window.__flowtestPick?.(${JSON.stringify(i.mode)})`);
          break;
        case 'cancelPick':
          await page.evaluate('window.__flowtestCancelPick?.()');
          break;
      }
    },
    snapshot: async () => page.screenshot({ type: 'jpeg', quality: 60 }).catch(() => null),
    async close() {
      closed = true;
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      await browser.close().catch(() => undefined);
    },
  };
}
