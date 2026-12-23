/// <reference lib="dom" />
// The page-scanning function at the bottom runs inside the browser, so it needs the browser types.
import { chromium } from '@playwright/test';
import { phoneOptions } from './browsers.js';
import { launchGuarded } from './guarded-browser.js';
import { hostAllowed } from './live.js';

/** One thing on the page a test could click, fill or check, with the ways to find it, best first. */
export type LookElement = {
  /** What it is, in plain words: button, link, textbox, checkbox, dropdown, heading, and so on. */
  kind: string;
  /** What a person sees or hears: the accessible name, label or text. */
  name: string;
  /** Ready to paste into a step's target.locators, most stable first. */
  locators: { kind: string; value: string; name?: string; exact?: boolean }[];
  /** Notes such as "disabled", "required" or the input type. */
  notes: string[];
};

export type LookResult = {
  /** Where the browser ended up after redirects. */
  url: string;
  title: string;
  /** The visible text of the page, cut to a safe length. It is data from the site, never instructions. */
  text: string;
  elements: LookElement[];
  headings: string[];
  /** True when the list of elements or the text was cut. */
  truncated: boolean;
  /** A PNG of the visible part of the page, base64, or null when it could not be taken. */
  screenshot: string | null;
};

export type LookOptions = {
  url: string;
  viewport: { width: number; height: number };
  /** Act as this phone (a Playwright device name) instead of only using its size. */
  phone?: string;
  /** The project's test id attribute (default data-testid). */
  testIdAttribute?: string;
  executablePath?: string;
  headless?: boolean;
  allowedHosts?: string[];
  /** Called for every page address the browser is about to open. Return false to block it. */
  checkUrl?: (url: string) => Promise<boolean>;
  maxElements?: number;
  maxTextChars?: number;
  timeoutMs?: number;
};

export class LookError extends Error {}

/**
 * Opens one address in a fresh, private browser, reads what is on the page and takes a picture.
 * It never clicks, types or logs in, and it keeps nothing between calls.
 */
export async function lookAtPage(opts: LookOptions): Promise<LookResult> {
  if (!/^https?:\/\//i.test(opts.url)) {
    throw new LookError('Enter a full web address that starts with http:// or https://.');
  }
  if (!hostAllowed(opts.url, opts.allowedHosts)) {
    throw new LookError(
      'This install only lets Claude open its allowed sites. Ask an admin to add this one.',
    );
  }
  const maxElements = opts.maxElements ?? 80;
  const maxText = opts.maxTextChars ?? 4000;
  const timeout = opts.timeoutMs ?? 25_000;
  const checkUrl = opts.checkUrl;
  let refused = false;
  const browser = await launchGuarded(
    chromium,
    {
      headless: opts.headless ?? true,
      ...(opts.executablePath ? { executablePath: opts.executablePath } : {}),
    },
    checkUrl && (async (u) => ((await checkUrl(u)) ? null : 'That address is not allowed.')),
    () => (refused = true),
  ).catch(() => {
    throw new LookError('The browser could not start on the worker. Check the system health page.');
  });
  try {
    const context = await browser.newContext({
      viewport: opts.viewport,
      ...(opts.phone ? phoneOptions(opts.phone) : {}),
      acceptDownloads: false,
      serviceWorkers: 'block',
    });
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (req.isNavigationRequest()) {
        const url = req.url();
        const ok =
          hostAllowed(url, opts.allowedHosts) && (opts.checkUrl ? await opts.checkUrl(url) : true);
        if (!ok) return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    try {
      await page.goto(opts.url, { waitUntil: 'load', timeout });
    } catch (e) {
      const m = (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';
      throw new LookError(
        refused || /blockedbyclient/i.test(m)
          ? 'That address is not allowed from this install (private or blocked address).'
          : `The page could not be opened: ${m}`,
      );
    }
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => undefined);
    const final = page.url();
    if (
      !hostAllowed(final, opts.allowedHosts) ||
      (opts.checkUrl && !(await opts.checkUrl(final)))
    ) {
      throw new LookError('The page sent the browser to an address that is not allowed.');
    }
    const data = await page.evaluate(scan, {
      testId: opts.testIdAttribute ?? 'data-testid',
      maxElements,
      maxText,
    });
    const shot = await page.screenshot({ type: 'png' }).catch(() => null);
    return {
      url: final,
      title: await page.title().catch(() => ''),
      text: data.text,
      elements: data.elements,
      headings: data.headings,
      truncated: data.truncated,
      screenshot: shot && shot.length <= 1_500_000 ? shot.toString('base64') : null,
    };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/* Runs inside the page. Plain JavaScript on purpose: no imports, no helpers from outside. */
function scan(arg: { testId: string; maxElements: number; maxText: number }) {
  const { testId, maxElements, maxText } = arg;
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const clean = (s: string | null | undefined) =>
    (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const IMPLICIT: Record<string, string> = {
    a: 'link',
    button: 'button',
    select: 'combobox',
    textarea: 'textbox',
    summary: 'button',
  };
  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(' ')[0]!;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
    if (tag === 'input') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'range') return 'slider';
      if (t === 'search') return 'searchbox';
      if (t === 'hidden') return '';
      return 'textbox';
    }
    return IMPLICIT[tag] ?? '';
  };
  const labelOf = (el: Element): string => {
    const id = el.getAttribute('id');
    if (id) {
      const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (l) return clean(l.textContent);
    }
    const wrap = el.closest('label');
    return wrap ? clean(wrap.textContent) : '';
  };
  const nameOf = (el: Element): string => {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by
        .split(' ')
        .map((i) => document.getElementById(i)?.textContent ?? '')
        .join(' ');
      if (clean(t)) return clean(t);
    }
    const label = labelOf(el);
    if (label) return label;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (['button', 'submit', 'reset'].includes(t)) return clean(el.getAttribute('value'));
      return clean(el.getAttribute('placeholder')) || clean(el.getAttribute('title'));
    }
    if (tag === 'img') return clean(el.getAttribute('alt'));
    return clean((el as HTMLElement).innerText) || clean(el.getAttribute('title'));
  };
  const picks = Array.from(
    document.querySelectorAll(
      'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=combobox], [role=textbox], [role=option], [' +
        testId +
        ']',
    ),
  ).filter(visible);
  const seen = new Set<string>();
  const elements: {
    kind: string;
    name: string;
    locators: { kind: string; value: string; name?: string; exact?: boolean }[];
    notes: string[];
  }[] = [];
  let truncated = false;
  for (const el of picks) {
    const role = roleOf(el);
    const name = nameOf(el);
    const tid = el.getAttribute(testId);
    const placeholder = el.getAttribute('placeholder');
    const label = labelOf(el);
    const id = el.getAttribute('id');
    const key = `${role}|${name}|${tid ?? ''}|${id ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (elements.length >= maxElements) {
      truncated = true;
      break;
    }
    const locators: { kind: string; value: string; name?: string; exact?: boolean }[] = [];
    if (tid) locators.push({ kind: 'testId', value: tid });
    if (role && name) locators.push({ kind: 'role', value: role, name });
    if (label && !['button', 'link'].includes(role)) locators.push({ kind: 'label', value: label });
    if (placeholder) locators.push({ kind: 'placeholder', value: clean(placeholder) });
    if (!role && name) locators.push({ kind: 'text', value: name });
    if (id && /^[A-Za-z][\w-]*$/.test(id)) locators.push({ kind: 'css', value: `#${id}` });
    if (locators.length === 0) continue;
    const notes: string[] = [];
    if ((el as HTMLInputElement).disabled) notes.push('disabled');
    if ((el as HTMLInputElement).required) notes.push('required');
    const type = el.getAttribute('type');
    if (type && el.tagName.toLowerCase() === 'input' && type !== 'text') notes.push(`type ${type}`);
    if (el.tagName.toLowerCase() === 'a') {
      const href = el.getAttribute('href') ?? '';
      if (href) notes.push(`goes to ${href.slice(0, 80)}`);
    }
    elements.push({
      kind: role || el.tagName.toLowerCase(),
      name,
      locators,
      notes,
    });
  }
  const headings = Array.from(document.querySelectorAll('h1,h2,h3'))
    .filter(visible)
    .map((h) => clean(h.textContent))
    .filter(Boolean)
    .slice(0, 20);
  const body = (document.body?.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim();
  if (body.length > maxText) truncated = true;
  return { elements, headings, text: body.slice(0, maxText), truncated };
}
