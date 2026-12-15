import { chromium } from '@playwright/test';
import { hostAllowed } from './live.js';

export interface PageControl {
  /** button, link, textbox, checkbox, select, heading, and so on. */
  role: string;
  /** What a person sees or hears: accessible name, label, placeholder or text. Never a typed value. */
  name: string;
  testId?: string;
  /** For inputs: the input type, for example password. */
  type?: string;
}

export interface PageLook {
  url: string;
  title: string;
  controls: PageControl[];
}

export interface InspectOptions {
  url: string;
  allowedHosts?: string[];
  executablePath?: string;
  headless?: boolean;
  /** Longest wait for the page, in milliseconds. Default 15 seconds. */
  timeoutMs?: number;
  maxControls?: number;
}

/** Runs inside the page. Kept as text because this package compiles without browser types. */
const COLLECT = String.raw`(limit) => {
      const out = [];
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
      };
      const clean = (s) =>
        (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const implicit = (el) => {
        const tag = el.tagName.toLowerCase();
        const type = el.type;
        if (tag === 'a') return 'link';
        if (tag === 'button') return 'button';
        if (tag === 'select') return 'combobox';
        if (tag === 'textarea') return 'textbox';
        if (/^h[1-6]$/.test(tag)) return 'heading';
        if (tag === 'input') {
          if (['checkbox', 'radio'].includes(type)) return type;
          if (['button', 'submit', 'reset'].includes(type)) return 'button';
          return 'textbox';
        }
        return el.getAttribute('role') ?? tag;
      };
      const nameOf = (el) => {
        const aria = el.getAttribute('aria-label');
        if (aria) return clean(aria);
        const id = el.getAttribute('id');
        const lab = id
          ? document.querySelector('label[for="' + CSS.escape(id) + '"]')
          : el.closest('label');
        if (lab) return clean(lab.textContent);
        const ph = el.getAttribute('placeholder');
        if (ph && el.tagName.toLowerCase() !== 'button') return clean(ph);
        if (el.tagName.toLowerCase() === 'input')
          return clean(
            el.type === 'submit' ? el.value : '',
          );
        return clean(el.textContent);
      };
      const nodes = document.querySelectorAll(
        'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=checkbox], [role=menuitem], h1, h2, h3',
      );
      for (const el of nodes) {
        if (out.length >= limit) break;
        if (!visible(el)) continue;
        const name = nameOf(el);
        const testId = el.getAttribute('data-testid') ?? undefined;
        if (!name && !testId) continue;
        const type =
          el.tagName.toLowerCase() === 'input' ? el.type : undefined;
        out.push({
          role: el.getAttribute('role') ?? implicit(el),
          name,
          ...(testId ? { testId } : {}),
          ...(type && type !== 'text' ? { type } : {}),
        });
      }
      return out;
    }`;

/**
 * Opens a page and lists what a person could click or type into, so an AI asked to write a test sees real
 * names and not guesses. Reads no typed values, no cookies and no hidden fields.
 */
export async function inspectPage(opts: InspectOptions): Promise<PageLook> {
  if (!/^https?:\/\//i.test(opts.url)) {
    throw new Error('Enter a full web address that starts with http:// or https://.');
  }
  if (!hostAllowed(opts.url, opts.allowedHosts)) {
    throw new Error(
      'This install only lets FlowTest open its allowed sites. Ask an admin to add this one.',
    );
  }
  const timeout = opts.timeoutMs ?? 15_000;
  const browser = await chromium.launch({
    headless: opts.headless ?? true,
    ...(opts.executablePath ? { executablePath: opts.executablePath } : {}),
  });
  try {
    const context = await browser.newContext();
    const allowed = opts.allowedHosts;
    if (allowed && allowed.length > 0) {
      await context.route('**/*', (route) =>
        route.request().isNavigationRequest() && !hostAllowed(route.request().url(), allowed)
          ? route.abort()
          : route.continue(),
      );
    }
    const page = await context.newPage();
    await page.goto(opts.url, { timeout, waitUntil: 'load' });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => undefined);
    const max = opts.maxControls ?? 80;
    const controls = (await page.evaluate(`(${COLLECT})(${max})`)) as PageControl[];
    return { url: page.url(), title: (await page.title()).slice(0, 120), controls };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
