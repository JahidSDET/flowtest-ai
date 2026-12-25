import {
  ApiSendError,
  assertApi,
  fetchApiToken,
  saveFromResponse,
  sendApiRequest,
  type TokenCache,
  type ApiExchange,
  type ApiRecord,
} from './api.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import {
  CUSTOM_TIMEOUT_MS,
  DEFAULT_TEST_ID_ATTRIBUTE,
  describeExtract,
  describeStep,
  GENERATE_KIND_LABELS,
  isSecretGenerated,
  isTouchStep,
  SWIPE_DISTANCES,
  extractPart,
  extractProblem,
  withInputDefaults,
  type Condition,
  type ExtractChoice,
  type Locator as FlowLocator,
  type Step,
  type Target,
  uploadMimeType,
} from '@flowtest/test-format';
import { walkSteps } from './flow.js';
import {
  browserLaunch,
  installName,
  isChromiumBased,
  phoneOptions,
  type BrowserName,
} from './browsers.js';
import { Tabs } from './tabs.js';
import { doubleTap, longPress, rotate, swipe } from './touch.js';
import { launchGuarded, type Refusal } from './guarded-browser.js';
import { BrowserHeaders } from './browser-headers.js';
import { rulesFor, type HeaderRule } from './headers.js';
import { maskSecrets } from './mask.js';
import { cover, ReplayRecorder } from './replay.js';
import { maskTrace } from './trace-mask.js';
import { RandomSource, bindRandom, expandRandom, randomOf, type GeneratedValue } from './random.js';
import { bestLocator, rankLocators } from './steps.js';
import { createPageHost, runInSandbox } from './sandbox.js';
import type { ExportCustomItem, ExportDataTable, ExportStepGroup, ExportTest } from './types.js';

const API_ONLY: string[] = [
  'apiToken',
  'apiRequest',
  'apiAssert',
  'setVariable',
  'generateValue',
  'callApiTest',
  'if',
  'else',
  'end',
  'repeat',
];

/** Steps that never change what the page shows, so the replay needs no new picture. */
/** The note the Playwright import leaves where it could not make a step (see playwright-import recorder). */
function isImportGap(step: Step): boolean {
  return step.type === 'addNote' && step.text.startsWith('Not imported');
}

const OFF_PAGE: string[] = [...API_ONLY, 'addNote', 'extractText'];

/** Steps that picture the page when they find their element, or that leave it to the steps inside them. */
const picturesItself = (s: Step) =>
  ('target' in s && s.target !== undefined) ||
  s.type === 'useStepGroup' ||
  OFF_PAGE.includes(s.type);

export type RunStatus = 'PASSED' | 'FAILED' | 'ERROR' | 'CANCELLED' | 'TIMED_OUT';

export interface RunTestInput {
  test: Pick<ExportTest, 'name' | 'definition'> & { dataTable?: ExportDataTable | null };
  baseUrl: string;
  /**
   * Asked before the browser or an API step reaches an address, and again after each redirect.
   * Returns null to allow it, or a plain-language reason to refuse.
   */
  checkUrl?: (url: string) => Promise<string | null>;
  /**
   * Request headers added, changed or removed on every request (environment rules plus the test's own).
   * Browser requests get them through the context; API steps send them unless the step sets the header itself.
   */
  requestHeaders?: HeaderRule[];
  /** Every variable the test can use, secrets included. They exist only inside the worker. */
  variables: Record<string, string>;
  /** Secret values, replaced by *** in every error message. */
  secretValues: string[];
  /** False keeps no API response bodies on the run page (the project setting). Default true. */
  storeApiBodies?: boolean;
  stepGroups: ExportStepGroup[];
  /** The published versions of the custom steps and checks the test uses. */
  customItems?: ExportCustomItem[];
  browser: BrowserName;
  /** Screen size of the page. Default 1280 x 720. */
  viewport?: { width: number; height: number };
  /**
   * Act as this phone (a Playwright device name such as "iPhone 17"): its screen, touch and user agent.
   * Replaces `viewport`. Clicks become taps, and the touch steps work.
   */
  phone?: string;
  /** How long one step may wait for its element. Default 15 seconds. */
  stepTimeoutMs?: number;
  /**
   * What to do when a step's best locator finds nothing or too many: `heal` (default) uses the next
   * locator that finds exactly one element and reports it, `suggest` only reports it, `off` does neither.
   */
  healing?: 'off' | 'suggest' | 'heal';
  /** How long the best locator gets before the others are tried. Default 4 seconds. */
  healAfterMs?: number;
  /** The attribute `testId` locators read. Default data-testid. */
  testIdAttribute?: string;
  /**
   * Seeds the random values: the same seed and name give the same value. Use the suite run's id
   * so the tests of a suite run agree on a name. Default: a new one for every run.
   */
  randomSeed?: string;
  /**
   * A saved browser sign-in (Playwright storage state as JSON: cookies and local storage). The browser starts
   * with it, so the test begins already signed in. It never appears in an error message or the replay.
   */
  loginState?: string;
  /** Where to go before the first step when `loginState` is used: the page the sign-in ended on. */
  startUrl?: string;
  /** When the test passes, hand its browser sign-in to `hooks.saveLogin` so other tests can start with it. */
  saveLogin?: boolean;
  /** The whole run must end by this time (epoch milliseconds). */
  deadline: number;
  /** Keep a Playwright trace and a step-by-step replay: never, only when the pass failed, or always. Default failed. */
  trace?: 'off' | 'failed' | 'always';
  /**
   * Keep a screen video of each pass: never, only when the pass did not pass, or always.
   * Default failed. The video is recorded either way (it cannot be added afterwards) and dropped when not kept.
   */
  video?: 'off' | 'failed' | 'always';
  headless?: boolean;
  /** Use an installed browser instead of the one Playwright downloaded. */
  executablePath?: string;
}

export interface StepEvent {
  rowIndex: number;
  position: number;
  step: Step;
  description: string;
  /** The sentence as written, with {{names}}, when the values were filled in (and so `description` differs). */
  rawDescription?: string;
  status: 'PASSED' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  /** Plain-language explanation with how to fix it. */
  error?: string;
  /** PNG of the page when the step failed. */
  screenshot?: Buffer;
  /** Milliseconds from the start of the pass to the end of this step; lines up with the log. */
  atMs?: number;
  /** Page address when the step failed. */
  pageUrl?: string;
  /** The locator used, in plain words, for steps that find an element. */
  locator?: string;
  /** Locators that were replaced while this step ran (self-healing). */
  heals?: HealEvent[];
  /** The request and response of an API step, with secrets masked. */
  api?: ApiRecord;
}

export interface HealEvent {
  /** The step that found nothing with its best locator (inside a step group, the inner step). */
  stepId: string;
  stepGroupId?: string;
  from: FlowLocator;
  to: FlowLocator;
  /** True when the run carried on with `to`; false when it only suggested it. */
  applied: boolean;
}

export interface LogEntry {
  /** Milliseconds since this pass started. */
  at: number;
  kind: 'console' | 'warning' | 'error' | 'network';
  text: string;
}

const MAX_LOG_ENTRIES = 300;

/** Videos are kept small to save disk: the page is scaled down to at most 960 pixels wide. */
export function videoSize(viewport?: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const w = viewport?.width ?? 1280;
  const h = viewport?.height ?? 720;
  const scale = Math.min(1, 960 / w);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(w * scale), height: even(h * scale) };
}

export interface RowEvent {
  rowIndex: number;
  label: string | null;
  status: RunStatus;
  durationMs: number;
  error?: string;
  /** Browser console messages, page errors and failed requests, secrets masked. */
  logs: LogEntry[];
  /** Playwright trace (zip) with secrets masked, kept according to `trace` in the input. */
  trace?: Buffer;
  /** The pass step by step with pictures (JSON, see `Replay`), kept when the trace is. */
  replay?: Buffer;
  /** Screen video of the pass (webm), kept according to `video` in the input. Small: at most 960 pixels wide. */
  video?: Buffer;
}

export interface RunHooks {
  stepFinished(e: StepEvent): Promise<void>;
  rowFinished(e: RowEvent): Promise<void>;
  /** Called between steps; return true when someone cancelled the run. */
  isCancelled(): Promise<boolean>;
  /** A "Save value from page" step asked to keep its value for other tests. The new value replaces the old one. */
  saveGlobalValue?(e: { name: string; value: string; secret: boolean }): Promise<void>;
  /** The test passed and `saveLogin` was set: the browser's sign-in as Playwright storage state JSON. */
  saveLogin?(state: string, info: { url?: string }): Promise<void>;
  /** A value was made by a "Generate a value" step, a {{random.x}} token or a data table cell. */
  generatedValue?(e: GeneratedValue & { rowIndex: number }): Promise<void>;
  /** The browser page of a pass is open (Chromium and Edge only can be watched). Called once per data row. */
  pageOpened?(page: Page, info: { rowIndex: number; chromium: boolean }): void;
  /** The page of that pass is about to close. */
  pageClosed?(page: Page): void;
}

export interface RunOutcome {
  status: RunStatus;
  error?: string;
}

/** A saved sign-in that cannot be read is ignored: the test then starts signed out and fails where it should. */
function parseLoginState(raw: string): { cookies: never[]; origins: never[] } | undefined {
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as { cookies: never[]; origins: never[] }) : undefined;
  } catch {
    return undefined;
  }
}

class Stop extends Error {
  constructor(readonly reason: 'CANCELLED' | 'TIMED_OUT') {
    super(reason);
  }
}

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
/** Fills in {{names}} only. The report uses this one so it never makes a second random value. */
const interpolateNames = (s: string, vars: Record<string, string>) =>
  s.replace(VAR, (whole, name: string) => vars[name] ?? whole);
/** Fills in {{names}}, then makes a value for every {{random.x}} token and {{timestamp}} left. */
const interpolate = (s: string, vars: Record<string, string>) =>
  expandRandom(interpolateNames(s, vars), vars);

/** What `getByTestId` does, for a project whose test id attribute is not data-testid. */
const testIdSelector = (attr: string, value: string) =>
  `[${attr}="${value.replace(/["\\]/g, '\\$&')}"]`;

function toLocator(
  page: Page,
  l: FlowLocator,
  vars: Record<string, string>,
  testIdAttribute: string = DEFAULT_TEST_ID_ATTRIBUTE,
): Locator {
  const v = interpolate(l.value, vars);
  const exact = l.exact ? { exact: true } : {};
  switch (l.kind) {
    case 'testId':
      return testIdAttribute === DEFAULT_TEST_ID_ATTRIBUTE
        ? page.getByTestId(v)
        : page.locator(testIdSelector(testIdAttribute, v));
    case 'role': {
      const role = v as Parameters<Page['getByRole']>[0];
      return l.name
        ? page.getByRole(role, { name: interpolate(l.name, vars), ...exact })
        : page.getByRole(role);
    }
    case 'label':
      return page.getByLabel(v, exact);
    case 'placeholder':
      return page.getByPlaceholder(v, exact);
    case 'altText':
      return page.getByAltText(v, exact);
    case 'title':
      return page.getByTitle(v, exact);
    case 'text':
      return page.getByText(v, exact);
    case 'css':
      return page.locator(v);
  }
}

/** The recorded element's identity, read from its locators and description: role and the names it had. */
function recordedIdentity(
  t: Target,
  vars: Record<string, string>,
): { role?: string; names: string[] } {
  const names = new Set<string>();
  let role: string | undefined;
  for (const l of t.locators) {
    if (l.kind === 'role') {
      role ??= l.value;
      if (l.name) names.add(interpolate(l.name, vars));
    } else if (l.kind !== 'css' && l.kind !== 'testId') names.add(interpolate(l.value, vars));
  }
  const quoted = /^"(.+)"/.exec(t.description ?? '')?.[1];
  if (quoted) names.add(quoted);
  return {
    ...(role ? { role } : {}),
    names: [...names].map((n) => n.trim().toLowerCase()).filter(Boolean),
  };
}

const IMPLICIT_ROLE: Record<string, string> = {
  button: 'button',
  a: 'link',
  select: 'combobox',
  textarea: 'textbox',
  summary: 'button',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  img: 'img',
  li: 'listitem',
  option: 'option',
};
const IMPLICIT_INPUT_ROLE: Record<string, string> = {
  button: 'button',
  submit: 'button',
  reset: 'button',
  image: 'button',
  checkbox: 'checkbox',
  radio: 'radio',
  range: 'slider',
  search: 'searchbox',
  number: 'spinbutton',
};

/**
 * Is the element a healing candidate found really the one that was recorded? It must have the same
 * role (when one was recorded) and carry one of the recorded names in its own name, label, text,
 * placeholder or title, or in the text just around it. A different button that happens to sit
 * where the old one was is not accepted.
 */
async function looksRecorded(
  candidate: Locator,
  identity: { role?: string; names: string[] },
): Promise<boolean> {
  if (!identity.role && identity.names.length === 0) return false;
  const facts = await candidate
    .evaluate(
      (el, tables) => {
        const clean = (x: string | null | undefined) => (x ?? '').replace(/\s+/g, ' ').trim();
        const tag = el.tagName.toLowerCase();
        const type = (el.getAttribute('type') ?? 'text').toLowerCase();
        const role =
          el.getAttribute('role')?.split(' ')[0] ??
          (tag === 'input'
            ? (tables.input[type] ?? 'textbox')
            : tag === 'a' && !el.hasAttribute('href')
              ? null
              : (tables.tag[tag] ?? null));
        const labels = [
          ...((el as unknown as { labels?: Iterable<{ textContent: string | null }> }).labels ??
            []),
        ];
        const own = [
          el.getAttribute('aria-label'),
          el.getAttribute('title'),
          el.getAttribute('placeholder'),
          el.getAttribute('alt'),
          el.getAttribute('value'),
          el.textContent,
          ...labels.map((l) => l.textContent),
        ].map(clean);
        const near = [el.parentElement?.textContent, el.previousElementSibling?.textContent].map(
          clean,
        );
        return {
          role,
          own: own.filter(Boolean),
          near: near.filter(Boolean).map((x) => x.slice(0, 300)),
        };
      },
      { tag: IMPLICIT_ROLE, input: IMPLICIT_INPUT_ROLE },
    )
    .catch(() => undefined);
  if (!facts) return false;
  if (identity.role && facts.role !== identity.role) return false;
  if (identity.names.length === 0) return true;
  const hay = [...facts.own, ...facts.near].map((x) => x.toLowerCase());
  return identity.names.some((n) => hay.some((h) => h.includes(n)));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits up to `ms` for the locator to match exactly one element. Returns how many it matched last. */
async function settle(loc: Locator, ms: number): Promise<number> {
  const end = Date.now() + ms;
  let n = 0;
  for (;;) {
    n = await loc.count().catch(() => 0);
    if (n === 1) return 1;
    if (n > 1) return n;
    if (Date.now() >= end) return n;
    await sleep(100);
  }
}

/**
 * Finds the element for a step. The best locator gets a short head start; if it matches nothing or
 * several elements, the next locators are tried and the first that matches exactly one element is used.
 * Every replacement is reported, so a healed run never hides that the page changed.
 */
async function resolve(
  page: Page,
  step: Step,
  t: Target,
  vars: Record<string, string>,
  ctx: Ctx,
  timeout: number,
  groupId: string | undefined,
): Promise<Locator> {
  const ranked = rankLocators(t);
  const make = (l: FlowLocator) => toLocator(page, l, vars, ctx.testIdAttribute);
  const primary = make(ranked[0]!);
  if (ctx.healing === 'off' || ranked.length < 2) return primary;
  if ((await settle(primary, Math.min(timeout, ctx.healAfterMs))) === 1) return primary;
  const identity = recordedIdentity(t, vars);
  // A check that cannot find its element has found a real problem, so it is never healed: the
  // replacement is only reported, and the step fails as it would without healing.
  const isCheck = step.type.startsWith('assert');
  for (const fallback of ranked.slice(1)) {
    const loc = make(fallback);
    if ((await loc.count().catch(() => 0)) !== 1) continue;
    if (!(await looksRecorded(loc, identity))) continue;
    const applied = ctx.healing === 'heal' && !isCheck;
    ctx.heals.push({
      stepId: step.id,
      ...(groupId ? { stepGroupId: groupId } : {}),
      from: ranked[0]!,
      to: fallback,
      applied,
    });
    return applied ? loc : primary;
  }
  return primary;
}

/** Cuts the part the choice describes out of a text, or explains in plain words why it cannot. */
function keepPart(raw: string, keep: ExtractChoice, vars: Record<string, string>): string {
  const spec: ExtractChoice = {
    ...keep,
    text: interpolate(keep.text, vars),
    endText: interpolate(keep.endText, vars),
  };
  const problem = extractProblem(spec);
  if (problem) throw new Error(problem);
  const part = extractPart(raw, spec);
  if (part === null)
    throw new Error(
      `Could not find ${describeExtract(spec)} in "${raw.slice(0, 80)}". Check the choice, or set the step to save an empty value when nothing matches.`,
    );
  return part;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How Chromium and Edge, Firefox, Node and WebKit say that a page did not open. */
const NOT_REACHED =
  /net::ERR|NS_ERROR|Blocked by Web Inspector|ECONNREFUSED|ENOTFOUND|Connection terminated unexpectedly|Could not connect|Error resolving|Connection refused/;

/** Turns a Playwright error into one plain sentence that says how to fix it. */
export function explainError(e: unknown, step: Step, timeoutMs: number, refusal?: Refusal): string {
  const raw = e instanceof Error ? e.message : String(e);
  // eslint-disable-next-line no-control-regex -- strips terminal colour codes from Playwright messages
  const clean = raw.replace(/\u001b\[[0-9;]*m/g, '');
  const first = clean.split('\n').find((l) => l.trim()) ?? 'Unknown error';
  const seconds = Math.round(timeoutMs / 100) / 10;
  if (step.type === 'custom') {
    if (/Timeout .*exceeded|waiting for/i.test(clean))
      return `The custom ${step.kind} "${step.name}" could not find an element within ${String(seconds)} seconds. Check the selector it uses and that the page shows it.`;
    return `The custom ${step.kind} "${step.name}" failed: ${first.slice(0, 300)}`;
  }
  if (/Timeout .*exceeded|waiting for/i.test(clean) && !/expect\(/.test(clean)) {
    if (step.type === 'navigate')
      return `The page did not load within ${seconds} seconds. Check the address and that the site is reachable from the FlowTest server.`;
    return `Could not find the element within ${seconds} seconds. Check that the page shows it, or re-pick it in the editor.`;
  }
  if (/expect\(/.test(clean) || /toBe|toHave|toContain/.test(first)) {
    const got = /Received(?: [a-z]+)?:\s*(.+)/.exec(clean)?.[1];
    const want = /Expected(?: [a-z]+)?:\s*(.+)/.exec(clean)?.[1];
    if (step.type === 'assertHidden')
      return 'The element was still visible. Check that the page really hides it at this point.';
    if (step.type === 'assertCount')
      return `The page had a different number of matching elements than expected. Update the number or the element.`;
    if (step.type === 'assertVisible')
      return 'The element was not visible. Check that the page really shows it at this point.';
    if (want && got)
      return `The check failed. Expected ${want.trim()} but the page had ${got.trim()}. Update the expected value or fix the page.`;
    return `The check failed after ${seconds} seconds. Compare the step with what the page shows and update whichever is wrong.`;
  }
  if (NOT_REACHED.test(clean) && refusal)
    return `The page was sent to ${refusal.origin}, which is not allowed. ${refusal.reason}`;
  if (NOT_REACHED.test(clean))
    return 'The site could not be reached. Check the environment address and that the site is running.';
  return first.slice(0, 300);
}

/** "role button named Sign in", for the debugging panel. */
export function describeLocatorUsed(step: Step): string | undefined {
  if (!('target' in step) || !step.target) return undefined;
  const l = bestLocator(step.target);
  const kind = {
    testId: 'test id',
    role: 'role',
    label: 'label',
    placeholder: 'placeholder',
    altText: 'alt text',
    title: 'title',
    text: 'text',
    css: 'CSS',
  }[l.kind];
  return `${kind} "${l.value}"${l.name ? ` named "${l.name}"` : ''}`;
}

const mask = maskSecrets;

const NEEDS_BROWSER =
  'This step needs a browser, but the test only has API steps before it. Add a "Go to" step first, or move browser steps into a test of their own.';

const NEEDS_PHONE =
  'This step needs a phone. Choose iPhone or Android as the device of this run, or remove the step.';

const isVisibleNow = (loc: Locator) =>
  loc
    .first()
    .isVisible()
    .catch(() => false);

/** Decides an If step. "Visible" waits a moment for the page to settle; the other checks look once. */
async function evalCondition(
  page: Page | undefined,
  c: Condition,
  vars: Record<string, string>,
  ctx: Ctx,
): Promise<boolean> {
  const v = (x: string) => interpolate(x, vars);
  if (c.kind === 'variableEquals') return (vars[c.name ?? ''] ?? '') === v(c.text);
  if (!page) throw new Error(NEEDS_BROWSER);
  if (c.kind === 'urlContains') return page.url().includes(v(c.text));
  if (!c.target) throw new Error('This If step has no element to look at. Pick one in the editor.');
  const loc = toLocator(page, bestLocator(c.target), vars, ctx.testIdAttribute).first();
  if (c.kind === 'visible')
    return loc.waitFor({ state: 'visible', timeout: 2000 }).then(
      () => true,
      () => false,
    );
  if (c.kind === 'notVisible') return !(await isVisibleNow(loc));
  return ((await loc.textContent({ timeout: 2000 }).catch(() => null)) ?? '').includes(v(c.text));
}

/** The file name a Content-Disposition header gives, if any. */
function dispositionName(header: string): string | undefined {
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through to the plain name */
    }
  }
  return /filename="?([^";]+)"?/i.exec(header)?.[1]?.trim();
}

/**
 * The page the click opened is a file the server marked as an attachment: fetch it with the page's
 * cookies. The browser already got there through the guarded connection, and redirects are not followed.
 */
async function fetchAttachment(
  page: Page,
  ctx: Ctx,
): Promise<{ name: string; size: number } | undefined> {
  const url = page.url();
  if (!/^https?:/i.test(url)) return undefined;
  if (await ctx.checkUrl?.(url).catch(() => 'The address could not be checked.')) return undefined;
  const res = await page.context().request.get(url, { maxRedirects: 0, timeout: 20_000 });
  const disposition = res.headers()['content-disposition'] ?? '';
  if (!res.ok() || !/^\s*attachment/i.test(disposition)) return undefined;
  const body = await res.body();
  const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  return { name: dispositionName(disposition) ?? (last || 'download'), size: body.length };
}

async function perform(
  givenPage: Page | undefined,
  step: Step,
  vars: Record<string, string>,
  ctx: Ctx,
  timeout: number,
  depth: number,
  groupId?: string,
  round = 0,
): Promise<boolean | undefined> {
  // Steps act on the current tab, which a Switch tab step may have changed since the page was handed in.
  const maybePage = ctx.tabs?.current ?? givenPage;
  const v = (s: string) => interpolate(s, vars);
  if (step.type === 'else' || step.type === 'end') return undefined;
  if (step.type === 'if') return evalCondition(maybePage, step.condition, vars, ctx);
  if (step.type === 'repeat') {
    if (round >= step.times) return false;
    if (!step.until) return true;
    if (!maybePage) throw new Error(NEEDS_BROWSER);
    return !(await isVisibleNow(
      toLocator(maybePage, bestLocator(step.until), vars, ctx.testIdAttribute),
    ));
  }
  if (step.type === 'apiRequest') {
    ctx.lastApi = undefined;
    ctx.apiRecord = undefined;
    try {
      const ex = await sendApiRequest(step, {
        baseUrl: ctx.baseUrl,
        variables: vars,
        secrets: ctx.secrets,
        timeoutMs: timeout,
        // A step may wait longer than the usual step timeout, but never past the end of the run.
        maxTimeoutMs: ctx.remaining(120_000),
        storeBody: ctx.storeApiBodies,
        ...(ctx.checkUrl ? { checkUrl: ctx.checkUrl } : {}),
        ...(ctx.requestHeaders?.length ? { headerRules: ctx.requestHeaders } : {}),
      });
      ctx.lastApi = ex;
      ctx.apiRecord = ex.record;
      saveFromResponse(step, ex, vars);
      if (step.save.length)
        ex.record.saved = step.save.map((s) => ({
          variable: s.variable,
          // A value read from the body is part of the body the project asked not to keep.
          value:
            !ctx.storeApiBodies && s.from === 'jsonPath'
              ? '***'
              : mask(vars[s.variable] ?? '', ctx.secrets).slice(0, 200),
        }));
    } catch (e) {
      if (e instanceof ApiSendError)
        ctx.apiRecord = { request: e.partial.record, durationMs: e.partial.durationMs };
      throw e;
    }
    return;
  }
  if (step.type === 'apiToken') {
    ctx.apiRecord = undefined;
    try {
      const r = await fetchApiToken(step, {
        baseUrl: ctx.baseUrl,
        variables: vars,
        secrets: ctx.secrets,
        timeoutMs: timeout,
        cache: ctx.tokens,
        ...(ctx.requestHeaders?.length ? { headerRules: ctx.requestHeaders } : {}),
        ...(ctx.checkUrl ? { checkUrl: ctx.checkUrl } : {}),
      });
      vars[step.name] = r.token;
      // From now on the token is hidden in every message and report.
      if (!ctx.secrets.includes(r.token)) ctx.secrets.push(r.token);
      ctx.apiRecord = r.record;
      ctx.captured = r.cached
        ? `Token saved as {{${step.name}}} (reused from earlier in this run)`
        : `Token saved as {{${step.name}}}`;
    } catch (e) {
      if (e instanceof ApiSendError)
        ctx.apiRecord = { request: e.partial.record, durationMs: e.partial.durationMs };
      throw e;
    }
    return;
  }
  if (step.type === 'apiAssert') {
    if (ctx.lastApi) ctx.apiRecord = ctx.lastApi.record;
    assertApi(step, ctx.lastApi, vars);
    return;
  }
  if (
    !maybePage &&
    step.type !== 'setVariable' &&
    step.type !== 'generateValue' &&
    step.type !== 'addNote' &&
    step.type !== 'extractText' &&
    step.type !== 'useStepGroup' &&
    step.type !== 'callApiTest'
  )
    throw new Error(NEEDS_BROWSER);
  // A page exists for every browser step: the guard above throws otherwise.
  const page = maybePage as Page;
  if (isTouchStep(step.type) && !ctx.phone) throw new Error(NEEDS_PHONE);
  const loc = async (t: Target) => {
    const found = await resolve(page, step, t, vars, ctx, timeout, groupId);
    const typed = step.type === 'fill' ? v(step.value) : '';
    if (ctx.secrets.some((x) => x.length >= 3 && typed.includes(x))) ctx.secretFields.push(found);
    await ctx.replay?.located(found, { gone: step.type === 'assertHidden' });
    return found;
  };
  const url = (u: string) => new URL(v(u), ctx.baseUrl).toString();
  switch (step.type) {
    case 'navigate':
      await page.goto(url(step.url), { timeout });
      return;
    case 'click': {
      const el = await loc(step.target);
      if (ctx.phone) await el.tap({ timeout });
      else await el.click({ timeout });
      return;
    }
    case 'fill':
      await (await loc(step.target)).fill(v(step.value), { timeout });
      return;
    case 'select':
      await (await loc(step.target)).selectOption({ label: v(step.option) }, { timeout });
      return;
    case 'check':
      await (await loc(step.target)).setChecked(step.checked, { timeout });
      return;
    case 'hover':
      await (await loc(step.target)).hover({ timeout });
      return;
    case 'dragDrop': {
      const from = await loc(step.target);
      const onto = await resolve(page, step, step.to, vars, ctx, timeout, groupId);
      await from.dragTo(onto, { timeout });
      return;
    }
    case 'switchTab':
      if (!ctx.tabs) throw new Error(NEEDS_BROWSER);
      await ctx.tabs.switchTo(
        step.which,
        step.urlContains ? v(step.urlContains) : undefined,
        timeout,
      );
      return;
    case 'closeTab':
      if (!ctx.tabs) throw new Error(NEEDS_BROWSER);
      await ctx.tabs.close();
      return;
    case 'doubleTap':
      await doubleTap(await loc(step.target), { timeout });
      return;
    case 'longPress':
      await longPress(await loc(step.target), step.milliseconds, { timeout });
      return;
    case 'swipe':
      await swipe(page, step.direction, {
        ...(step.target ? { on: await loc(step.target) } : {}),
        percent: SWIPE_DISTANCES[step.distance],
        timeout,
      });
      return;
    case 'rotate':
      await rotate(page, step.orientation, ctx.phone!);
      return;
    case 'uploadFile': {
      const f = step.file;
      const buffer = Buffer.from(
        f.encoding === 'base64' ? f.content : v(f.content),
        f.encoding === 'base64' ? 'base64' : 'utf8',
      );
      await (
        await loc(step.target)
      ).setInputFiles({ name: f.name, mimeType: uploadMimeType(f), buffer }, { timeout });
      return;
    }
    case 'downloadFile': {
      const el = await loc(step.target);
      const started = page.waitForEvent('download', { timeout });
      started.catch(() => undefined);
      const before = page.url();
      await el.click({ timeout });
      const got = await started.then(
        async (download) => {
          const failure = await download.failure();
          if (failure)
            throw new Error(
              `The download of "${download.suggestedFilename()}" did not finish (${failure}).`,
            );
          return {
            name: download.suggestedFilename(),
            size: (await stat(await download.path())).size,
          };
        },
        async () => {
          // Some engines (seen in WebKit) open a file they can show, such as text, csv or an image,
          // even when the server says "attachment", and report no download. Fetch it ourselves then.
          const found = page.url() !== before ? await fetchAttachment(page, ctx) : undefined;
          if (found) return found;
          throw new Error(
            'No file was downloaded after the click. Check that this is the button or link that starts the download.',
          );
        },
      );
      const { name, size } = got;
      const wantName = v(step.fileName);
      if (wantName) {
        const ok = step.fileNameMatch === 'equals' ? name === wantName : name.includes(wantName);
        if (!ok)
          throw new Error(
            `The downloaded file is called "${name}", but the step expects a name that ${step.fileNameMatch === 'equals' ? 'is' : 'contains'} "${wantName}".`,
          );
      }
      if (step.extension && !name.toLowerCase().endsWith(`.${step.extension.toLowerCase()}`))
        throw new Error(`The downloaded file "${name}" is not a .${step.extension} file.`);
      if (step.minBytes !== undefined && size < step.minBytes)
        throw new Error(
          `The downloaded file "${name}" is ${String(size)} bytes, smaller than the ${String(step.minBytes)} bytes the step expects.`,
        );
      if (step.maxBytes !== undefined && size > step.maxBytes)
        throw new Error(
          `The downloaded file "${name}" is ${String(size)} bytes, larger than the ${String(step.maxBytes)} bytes the step allows.`,
        );
      if (step.saveName) vars[step.saveName] = name;
      return;
    }
    case 'pressKey':
      if (step.target) await (await loc(step.target)).press(step.key, { timeout });
      else await page.keyboard.press(step.key);
      return;
    case 'waitFor':
      if (step.target) await (await loc(step.target)).waitFor({ timeout });
      else await page.waitForTimeout(Math.min(step.milliseconds ?? 1000, Math.max(0, timeout)));
      return;
    case 'assertVisible':
      await expect(await loc(step.target)).toBeVisible({ timeout });
      return;
    case 'assertText': {
      const el = await loc(step.target);
      if (step.match === 'equals') await expect(el).toHaveText(v(step.text), { timeout });
      else await expect(el).toContainText(v(step.text), { timeout });
      return;
    }
    case 'assertUrl':
      if (step.match === 'equals') await expect(page).toHaveURL(url(step.url), { timeout });
      else await expect(page).toHaveURL(new RegExp(escapeRegExp(v(step.url))), { timeout });
      return;
    case 'assertTitle':
      if (step.match === 'equals') await expect(page).toHaveTitle(v(step.text), { timeout });
      else await expect(page).toHaveTitle(new RegExp(escapeRegExp(v(step.text))), { timeout });
      return;
    case 'assertValue':
      await expect(await loc(step.target)).toHaveValue(v(step.value), { timeout });
      return;
    case 'assertHidden':
      await expect(await loc(step.target)).toBeHidden({ timeout });
      return;
    case 'assertDisabled': {
      const el = await loc(step.target);
      if (step.state === 'disabled') await expect(el).toBeDisabled({ timeout });
      else await expect(el).toBeEnabled({ timeout });
      return;
    }
    case 'assertCount': {
      const el = await loc(step.target);
      if (step.compare === 'equals') await expect(el).toHaveCount(step.count, { timeout });
      else {
        const poll = expect.poll(() => el.count(), { timeout });
        if (step.compare === 'atLeast') await poll.toBeGreaterThanOrEqual(step.count);
        else await poll.toBeLessThanOrEqual(step.count);
      }
      return;
    }
    case 'setVariable':
      vars[step.name] = v(step.value);
      return;
    case 'generateValue': {
      const source = randomOf(vars);
      if (!source) throw new Error('Random values are not available in this run.');
      const { kind, name, type: _t, id: _i, note: _n, ...options } = step;
      void [_t, _i, _n];
      const again = source.nextRun(`${groupId ?? ''}/${step.id}`);
      const value = source.generate(kind, options, name, again ? `#${String(again)}` : '');
      vars[name] = value;
      const shown = isSecretGenerated(kind, name) ? '••••' : value;
      ctx.captured = `Made ${GENERATE_KIND_LABELS[kind]} "${shown}" and saved it as {{${name}}}`;
      return;
    }
    case 'addNote':
      ctx.captured = `Note: ${mask(v(step.text), ctx.secrets)}`;
      return;
    case 'extractText': {
      const raw = v(step.source);
      let value = '';
      if (raw.includes('{{'))
        throw new Error(
          'The text to take a part from still holds a {{name}} that has no value. Save that value in an earlier step, or fix the name.',
        );
      try {
        value = keepPart(raw, step.keep, vars);
      } catch (e) {
        if (step.whenMissing === 'fail') throw e;
      }
      vars[step.name] = value;
      if (step.secret && value) ctx.secrets.push(value);
      if (step.saveGlobal) await ctx.saveGlobal?.({ name: step.name, value, secret: step.secret });
      const shown = step.secret ? '***' : value.length > 120 ? `${value.slice(0, 120)}…` : value;
      ctx.captured = `Saved "${shown}" as {{${step.name}}}${step.saveGlobal ? ' (also for other tests)' : ''}`;
      return;
    }
    case 'saveValue': {
      const el = await loc(step.target);
      const raw = (
        step.source === 'value' ? await el.inputValue({ timeout }) : await el.innerText({ timeout })
      ).trim();
      const value = step.keep ? keepPart(raw, step.keep, vars) : raw;
      vars[step.name] = value;
      if (step.secret && value) ctx.secrets.push(value);
      if (step.saveGlobal) await ctx.saveGlobal?.({ name: step.name, value, secret: step.secret });
      const shown = step.secret ? '***' : value.length > 120 ? `${value.slice(0, 120)}…` : value;
      ctx.captured = `Saved "${shown}" as {{${step.name}}}${step.saveGlobal ? ' (also for other tests)' : ''}`;
      return;
    }
    case 'custom': {
      const item = ctx.customs.get(`${step.itemId}@${String(step.version)}`);
      if (!item)
        throw new Error(
          `The custom ${step.kind} "${step.name}" (version ${String(step.version)}) is not available any more. Pick it again in the editor, or remove the step.`,
        );
      const given = Object.fromEntries(Object.entries(step.inputs).map(([k, val]) => [k, v(val)]));
      const inputs = withInputDefaults(item.inputs, given);
      const result = await runInSandbox({
        code: item.code,
        inputs,
        timeoutMs: Math.min(CUSTOM_TIMEOUT_MS, Math.max(1000, ctx.remaining(CUSTOM_TIMEOUT_MS))),
        host: createPageHost(page, {
          timeoutMs: Math.min(timeout, 15_000),
          resolveUrl: url,
          ...(ctx.checkUrl ? { checkUrl: ctx.checkUrl } : {}),
        }),
      });
      Object.assign(vars, result.vars);
      ctx.captured = [
        ...result.logs.map((l) => mask(l, ctx.secrets)),
        ...Object.keys(result.vars).map((k) => `Saved {{${k}}}`),
      ].join('\n');
      if (!ctx.captured) ctx.captured = undefined;
      if (!result.ok) throw new Error(mask(result.error ?? 'The custom step failed.', ctx.secrets));
      return;
    }
    case 'callApiTest':
    case 'useStepGroup': {
      // An API test called by a step is passed in with the step groups, under the test's id.
      const refId = step.type === 'callApiTest' ? step.testId : step.stepGroupId;
      const group = ctx.groups.get(refId);
      if (!group)
        throw new Error(
          step.type === 'callApiTest'
            ? 'This API test is not available any more. Pick another one, or remove the step.'
            : 'This test step group no longer exists. Replace or remove the step.',
        );
      if (depth > 10)
        throw new Error(`The test step group "${group.name}" runs itself. Remove that step.`);
      await walkSteps(group.steps, {
        async run(i, r) {
          const inner = group.steps[i]!;
          await ctx.checkStop();
          const text = () => interpolateNames(describeStep(inner), vars);
          await ctx.replay?.begin(ctx.position, depth + 1, text(), picturesItself(inner));
          try {
            const answer = await perform(
              maybePage,
              inner,
              vars,
              ctx,
              ctx.remaining(timeout),
              depth + 1,
              refId,
              r,
            );
            await ctx.replay?.end({ description: text(), quiet: OFF_PAGE.includes(inner.type) });
            return answer;
          } catch (e) {
            if (e instanceof Stop) {
              await ctx.replay?.end({ quiet: true });
              throw e;
            }
            const why = explainError(e, inner, timeout);
            await ctx.replay?.end({ error: why });
            throw new Error(`In test step group "${group.name}": ${why}`, { cause: e });
          }
        },
      });
      return;
    }
  }
}

interface Ctx {
  /** Takes pictures for the step-by-step replay; not set when none is kept. */
  replay?: ReplayRecorder | undefined;
  /** Fields a secret was typed into in this pass: covered in every picture of the page. */
  secretFields: Locator[];
  /** The tabs of this pass: steps act on the current one. */
  tabs?: Tabs | undefined;
  /** Position of the test step being run. */
  position: number;
  baseUrl: string;
  /** The Playwright device this run acts as, if any. */
  phone?: string | undefined;
  checkUrl?: ((url: string) => Promise<string | null>) | undefined;
  secrets: string[];
  requestHeaders?: HeaderRule[] | undefined;
  /** Tokens already fetched in this run, so later "Get a token" steps with the same settings reuse them. */
  tokens: TokenCache;
  /** False when the project keeps no API response bodies. */
  storeApiBodies: boolean;
  /** The response of the latest API request, for checks that follow it. */
  lastApi?: ApiExchange | undefined;
  /** What to show on the run page for the step that just ran. */
  apiRecord?: ApiRecord | undefined;
  /** For a "Save value from page" step: the sentence to show on the run page, with the value (hidden when secret). */
  captured?: string | undefined;
  saveGlobal?: RunHooks['saveGlobalValue'];
  healing: 'off' | 'suggest' | 'heal';
  healAfterMs: number;
  testIdAttribute: string;
  /** Locators replaced since the current step started. */
  heals: HealEvent[];
  groups: Map<string, ExportStepGroup>;
  /** Custom steps and checks by `id@version`. */
  customs: Map<string, ExportCustomItem>;
  checkStop(): Promise<void>;
  remaining(timeout: number): number;
}

/** Runs one test (once per data table row) in a fresh browser context per row. */
export async function runTest(input: RunTestInput, hooks: RunHooks): Promise<RunOutcome> {
  const stepTimeout = input.stepTimeoutMs ?? 15_000;
  const groups = new Map(input.stepGroups.map((g) => [g.id, g]));
  const stepGroupName = (id: string) => groups.get(id)?.name;
  const ctx: Ctx = {
    secretFields: [],
    position: 0,
    baseUrl: input.baseUrl,
    phone: input.phone,
    checkUrl: input.checkUrl,
    secrets: input.secretValues,
    requestHeaders: input.requestHeaders,
    tokens: new Map(),
    storeApiBodies: input.storeApiBodies ?? true,
    healing: input.healing ?? 'heal',
    healAfterMs: input.healAfterMs ?? 4000,
    testIdAttribute: input.testIdAttribute ?? DEFAULT_TEST_ID_ATTRIBUTE,
    heals: [],
    groups,
    customs: new Map((input.customItems ?? []).map((c) => [`${c.id}@${String(c.version)}`, c])),
    saveGlobal: hooks.saveGlobalValue,
    async checkStop() {
      if (Date.now() >= input.deadline) throw new Stop('TIMED_OUT');
      if (await hooks.isCancelled()) throw new Stop('CANCELLED');
    },
    remaining: (t) => Math.max(1, Math.min(t, input.deadline - Date.now())),
  };

  const stepsAll = input.test.definition.steps;
  /** Tests made only of API steps never open a browser. */
  const needsBrowser = stepsAll.some((x) =>
    x.type === 'useStepGroup' || x.type === 'callApiTest'
      ? (groups.get(x.type === 'callApiTest' ? x.testId : x.stepGroupId)?.steps ?? []).some(
          (g) => !API_ONLY.includes(g.type),
        ) || !groups.has(x.type === 'callApiTest' ? x.testId : x.stepGroupId)
      : !API_ONLY.includes(x.type),
  );
  let browser: Browser | undefined;
  /** Addresses the policy refused since the current step started. */
  const refusals: Refusal[] = [];
  let logRefusal: (r: Refusal) => void = () => undefined;
  const refused = (r: Refusal) => {
    refusals.push(r);
    logRefusal(r);
  };
  try {
    if (needsBrowser) {
      const { type, options } = browserLaunch(input.browser, input.executablePath);
      browser = await launchGuarded(
        type,
        { ...options, headless: input.headless ?? true },
        input.checkUrl,
        refused,
      );
    }
  } catch (e) {
    return {
      status: 'ERROR',
      error: `The ${input.browser} browser could not start on the worker. Install it with "npx playwright install ${installName(input.browser)}" or use another browser. (${mask(
        (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '',
        input.secretValues,
      )})`,
    };
  }

  const phone = input.phone ? phoneOptions(input.phone) : undefined;
  const viewport = phone?.viewport ?? input.viewport;
  const rows: { label: string | null; vars: Record<string, string> }[] = input.test.dataTable
    ? input.test.dataTable.rows.map((r, i) => ({
        label: `Row ${input.test.dataTable?.rowNumbers?.[i] ?? i + 1}`,
        vars: r,
      }))
    : [{ label: null, vars: {} }];
  let worst: RunStatus = 'PASSED';
  let runError: string | undefined;
  try {
    for (const [rowIndex, row] of rows.entries()) {
      const started = Date.now();
      const videoMode = input.video ?? 'failed';
      const videoDir =
        browser && videoMode !== 'off'
          ? await mkdtemp(path.join(tmpdir(), 'flowtest-video-'))
          : undefined;
      const context = browser
        ? await browser.newContext({
            baseURL: input.baseUrl,
            ...(viewport ? { viewport } : {}),
            ...phone,
            ...(input.loginState ? { storageState: parseLoginState(input.loginState) } : {}),
            ...(videoDir ? { recordVideo: { dir: videoDir, size: videoSize(viewport) } } : {}),
          })
        : undefined;
      const guard = input.checkUrl;
      const headerRules = input.requestHeaders;
      const browserHeaders =
        context && headerRules?.length
          ? new BrowserHeaders(
              context,
              (url) => rulesFor(url, input.baseUrl, headerRules, vars),
              isChromiumBased(input.browser),
              async (url) => {
                const why = await guard?.(url).catch(() => 'The address could not be checked.');
                if (why) refused({ origin: new URL(url).origin, reason: why });
                return why ?? null;
              },
            )
          : undefined;
      if (context && (guard || browserHeaders)) {
        // Block anything the policy refuses, including sub-requests to other hosts. Redirects and web sockets
        // are not reported here; the browser's guarded connection refuses those.
        await context.route('**/*', async (route) => {
          const url = route.request().url();
          if (!/^https?:/i.test(url)) return route.continue();
          const why = await guard?.(url).catch(() => 'The address could not be checked.');
          if (why) {
            refused({ origin: new URL(url).origin, reason: why });
            return route.abort('blockedbyclient');
          }
          if (!browserHeaders) return route.continue();
          // A request cut off by a closing page, or an illegal header value, must not end the worker.
          return browserHeaders
            .route(route)
            .catch(() => route.abort('failed').catch(() => undefined));
        });
      }
      const traceMode = context ? (input.trace ?? 'failed') : 'off';
      if (context && traceMode !== 'off')
        // No film strip: it would show typed secrets, and the replay has a clear picture of every step.
        await context.tracing.start({ screenshots: false, snapshots: true }).catch(() => undefined);
      const page = context ? await context.newPage() : undefined;
      ctx.secretFields = [];
      ctx.replay =
        page && traceMode !== 'off'
          ? new ReplayRecorder(page, started, ctx.secretFields)
          : undefined;
      if (page) await browserHeaders?.start(page);
      if (page) hooks.pageOpened?.(page, { rowIndex, chromium: isChromiumBased(input.browser) });
      const logs: LogEntry[] = [];
      const addLog = (kind: LogEntry['kind'], text: string) => {
        if (logs.length < MAX_LOG_ENTRIES)
          logs.push({
            at: Date.now() - started,
            kind,
            text: mask(text, input.secretValues).slice(0, 500),
          });
      };
      logRefusal = (r) => addLog('network', `Blocked: ${r.origin}. ${r.reason}`);
      const watch = (p: Page) => {
        p.on('console', (m) => {
          const t = m.type();
          addLog(t === 'error' ? 'error' : t === 'warning' ? 'warning' : 'console', m.text());
        });
        p.on('pageerror', (e) => addLog('error', `Page error: ${e.message}`));
        p.on('requestfailed', (r) =>
          addLog(
            'network',
            `Request failed: ${r.method()} ${r.url()} (${r.failure()?.errorText ?? 'unknown'})`,
          ),
        );
        p.on('response', (r) => {
          if (r.status() >= 400)
            addLog('network', `${r.status()} ${r.request().method()} ${r.url()}`);
        });
      };
      if (page && context) {
        // Tabs that a click opens are watched too; the replay follows the one the steps act on.
        ctx.tabs = new Tabs(context, page, {
          opened: (p) => {
            watch(p);
            if (p !== page) ctx.replay?.listen(p);
          },
          switched: (p) => ctx.replay?.follow(p),
        });
      } else ctx.tabs = undefined;
      const vars: Record<string, string> = {
        baseUrl: input.baseUrl,
        ...input.variables,
      };
      // Random values: one source per pass, so a name keeps its value through the whole pass.
      const source = new RandomSource(
        `${input.randomSeed ?? randomUUID()}:${String(rowIndex)}`,
        Date.now,
        (g) => {
          if (g.secret && g.value) input.secretValues.push(g.value);
          void hooks.generatedValue?.({ ...g, rowIndex })?.catch(() => undefined);
        },
      );
      bindRandom(vars, source);
      // A data table cell may hold a token such as {{random.email}}: each row gets its own value.
      for (const [column, cell] of Object.entries(row.vars))
        vars[column] = source.expand(cell, column);
      const steps = input.test.definition.steps;
      // Set from inside the step walker, which TypeScript cannot follow, hence the explicit type.
      let rowStatus = 'PASSED' as RunStatus;
      let rowError: string | undefined;
      let trace: Buffer | undefined;
      let replay: Buffer | undefined;
      let video: Buffer | undefined;
      try {
        const reported = new Set<number>();
        // The report shows the real values (a full address, not {{baseUrl}}); secrets show as ••••.
        const withValues = (e: Parameters<RunHooks['stepFinished']>[0]) => {
          let text = interpolateNames(e.description, vars);
          for (const sv of input.secretValues)
            if (sv.length >= 3) text = text.split(sv).join('••••');
          return text === e.description
            ? e
            : { ...e, description: text, rawDescription: e.description };
        };
        const report = (e: Parameters<RunHooks['stepFinished']>[0]) => {
          reported.add(e.position);
          return hooks.stepFinished(withValues(e));
        };
        // A test that starts signed in begins on the page the sign-in ended on.
        if (page && input.startUrl && input.loginState)
          await page.goto(input.startUrl, { timeout: 30_000 }).catch(() => undefined);
        try {
          await walkSteps(steps, {
            async run(position, round) {
              const step = steps[position]!;
              const description = describeStep(step, { stepGroup: stepGroupName });
              const t0 = Date.now();
              ctx.heals.length = 0;
              refusals.length = 0;
              ctx.apiRecord = undefined;
              ctx.captured = undefined;
              ctx.position = position;
              const text = () => interpolateNames(ctx.captured ?? description, vars);
              await ctx.replay?.begin(position, 0, text(), picturesItself(step));
              try {
                await ctx.checkStop();
                const answer = await perform(
                  page,
                  step,
                  vars,
                  ctx,
                  ctx.remaining(stepTimeout),
                  0,
                  undefined,
                  round,
                );
                const t1 = Date.now();
                await ctx.replay?.end({
                  description: text(),
                  quiet: OFF_PAGE.includes(step.type),
                });
                await report({
                  rowIndex,
                  position,
                  step,
                  description: ctx.captured ?? description,
                  // A line the Playwright import could not turn into a step is shown as skipped,
                  // so a green test never hides that part of the original was left out.
                  status: isImportGap(step) ? 'SKIPPED' : 'PASSED',
                  durationMs: t1 - t0,
                  atMs: t1 - started,
                  ...(ctx.heals.length ? { heals: [...ctx.heals] } : {}),
                  ...(ctx.apiRecord ? { api: ctx.apiRecord } : {}),
                });
                return answer;
              } catch (e) {
                const t1 = Date.now();
                if (e instanceof Stop) {
                  await ctx.replay?.end({ quiet: true });
                  rowStatus = e.reason;
                  rowError =
                    e.reason === 'CANCELLED'
                      ? 'The run was cancelled.'
                      : 'The run took longer than its time limit and was stopped. Raise the limit or split the test.';
                  await report({
                    rowIndex,
                    position,
                    step,
                    description,
                    status: 'SKIPPED',
                    durationMs: 0,
                  });
                  return 'stop';
                }
                rowStatus = 'FAILED';
                rowError = mask(
                  e instanceof Error && e.message.startsWith('In test step group')
                    ? e.message
                    : explainError(e, step, stepTimeout, refusals.at(-1)),
                  input.secretValues,
                );
                await ctx.replay?.end({ error: rowError });
                const shown = ctx.tabs?.current ?? page;
                const screenshot = await shown
                  ?.screenshot(cover(ctx.secretFields))
                  .catch(() => undefined);
                await report({
                  rowIndex,
                  position,
                  step,
                  description,
                  status: 'FAILED',
                  durationMs: t1 - t0,
                  atMs: t1 - started,
                  ...(shown ? { pageUrl: shown.url() } : {}),
                  ...(describeLocatorUsed(step) ? { locator: describeLocatorUsed(step)! } : {}),
                  error: rowError,
                  ...(ctx.heals.length ? { heals: [...ctx.heals] } : {}),
                  ...(ctx.apiRecord ? { api: ctx.apiRecord } : {}),
                  ...(screenshot ? { screenshot } : {}),
                });
                return 'stop';
              }
            },
          });
        } catch (e) {
          // Not a step failing: the blocks do not match, or the test ran too many steps.
          rowStatus = 'FAILED';
          rowError = e instanceof Error ? e.message : String(e);
        }
        // Steps that never ran (after a failure, or in a branch that was not taken) are listed as skipped.
        for (const [position, step] of steps.entries()) {
          if (reported.has(position)) continue;
          await report({
            rowIndex,
            position,
            step,
            description: describeStep(step, { stepGroup: stepGroupName }),
            status: 'SKIPPED',
            durationMs: 0,
          });
        }
      } finally {
        if (context && traceMode !== 'off') {
          const keep = traceMode === 'always' || rowStatus !== 'PASSED';
          const dir = await mkdtemp(path.join(tmpdir(), 'flowtest-trace-'));
          const file = path.join(dir, 'trace.zip');
          await context.tracing.stop(keep ? { path: file } : {}).catch(() => undefined);
          if (keep) {
            // A trace that cannot be masked is dropped: it holds everything that was typed.
            trace = await readFile(file)
              .then((zip) => maskTrace(zip, input.secretValues, { keepBodies: ctx.storeApiBodies }))
              .catch(() => undefined);
            replay = await ctx.replay?.finish(input.secretValues);
          }
          await rm(dir, { recursive: true, force: true });
        }
        if (page) hooks.pageClosed?.(page);
        if (context && input.saveLogin && rowStatus === 'PASSED' && hooks.saveLogin)
          await context
            .storageState()
            .then((state) =>
              hooks.saveLogin?.(JSON.stringify(state), { url: context.pages().at(-1)?.url() }),
            )
            .catch(() => undefined);
        await context?.close().catch(() => undefined);
        // The video file is complete only once the context is closed.
        if (videoDir) {
          if (videoMode === 'always' || rowStatus !== 'PASSED') {
            const file = await page
              ?.video()
              ?.path()
              .catch(() => undefined);
            if (file) video = await readFile(file).catch(() => undefined);
          }
          await rm(videoDir, { recursive: true, force: true });
        }
      }
      await hooks.rowFinished({
        rowIndex,
        label: row.label,
        status: rowStatus,
        durationMs: Date.now() - started,
        ...(rowError ? { error: rowError } : {}),
        logs,
        ...(trace ? { trace } : {}),
        ...(replay ? { replay } : {}),
        ...(video ? { video } : {}),
      });
      if (rowStatus === 'CANCELLED' || rowStatus === 'TIMED_OUT') {
        return { status: rowStatus, ...(rowError ? { error: rowError } : {}) };
      }
      if (rowStatus === 'FAILED' && worst === 'PASSED') worst = 'FAILED';
    }
  } catch (e) {
    return {
      status: 'ERROR',
      error: mask(e instanceof Error ? e.message.split('\n')[0]! : String(e), input.secretValues),
    };
  } finally {
    await browser?.close().catch(() => undefined);
  }
  return { status: worst, ...(runError ? { error: runError } : {}) };
}
