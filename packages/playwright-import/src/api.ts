import type { Condition, Step } from '@flowtest/test-format';
import {
  and,
  byRole,
  bySelector,
  byTestId,
  byText,
  enterFrame,
  having,
  inside,
  nth,
  or,
  titleLike,
  plainRegex,
  say,
  toTarget,
  visibleOnly,
  withText,
  type Found,
  type Text,
  type TextKind,
} from './locators.js';
import { safeName, type Recorder } from './recorder.js';
import { UNDEF, fail, prim, unknown, type ReadKind, type V } from './values.js';

/** What the Playwright part needs from the part that reads the code. */
export interface Host {
  /** The test being read; fails when code at the top of a file touches the page. */
  rec: () => Recorder;
  call: (fn: V, args: V[]) => V;
  text: (v: V) => string;
  /** Adds a "came over differently" remark for the line being read. */
  changed: (why: string) => void;
  /** Marks a gap for the line being read, and goes on with the rest of it. */
  missing: (why: string) => void;
  /** The name of the variable being set, to name a saved value after it. */
  hint: () => string;
  /** The test id attribute the files use, and the one the FlowTest project uses. */
  testIdAttribute: string;
  projectTestId: string;
}

export const field = (v: V | undefined, name: string): V =>
  v?.t === 'obj' ? (v.m.get(name) ?? UNDEF) : UNDEF;
const isSet = (v: V | undefined): v is V => !!v && !(v.t === 'prim' && v.v === undefined);
const isTrue = (v: V | undefined) => v?.t === 'prim' && v.v === true;
const num = (v: V | undefined): number | undefined =>
  v?.t === 'prim' && typeof v.v === 'number' ? v.v : undefined;

function textOr(h: Host, v: V | undefined): Text {
  if (!v || !isSet(v)) fail('The text to look for is missing.');
  return v.t === 'regex' ? { source: v.source, flags: v.flags } : h.text(v);
}

// ---- finding elements ----

const GET_BY: Record<string, TextKind> = {
  getByLabel: 'label',
  getByPlaceholder: 'placeholder',
  getByAltText: 'altText',
  getByTitle: 'title',
  getByText: 'text',
};
const ROLE_STATES = ['checked', 'disabled', 'expanded', 'level', 'pressed', 'selected'] as const;

function filtered(h: Host, base: Found, o: V | undefined): Found {
  if (o?.t !== 'obj') return base;
  let f = base;
  for (const [key, not] of [
    ['hasText', false],
    ['hasNotText', true],
  ] as const) {
    const x = field(o, key);
    if (isSet(x)) f = withText(f, textOr(h, x), not);
  }
  for (const [key, not] of [
    ['has', false],
    ['hasNot', true],
  ] as const) {
    const x = field(o, key);
    if (x.t === 'loc') f = having(f, x.loc, not);
    else if (isSet(x)) fail(`The "${key}" filter could not be read.`);
  }
  if (isTrue(field(o, 'visible'))) f = visibleOnly(f);
  return f;
}

/** getByRole, locator and the like, on the page, a frame or another element. */
function find(h: Host, name: string, args: V[]): Found | undefined {
  const [a, o] = args;
  if (GET_BY[name]) return byText(GET_BY[name], textOr(h, a), isTrue(field(o, 'exact')));
  if (name === 'getByTestId')
    return byTestId(textOr(h, a), h.testIdAttribute, h.testIdAttribute === h.projectTestId);
  if (name === 'getByRole') {
    const n = field(o, 'name');
    const states = ROLE_STATES.flatMap((k): [string, string][] => {
      const x = field(o, k);
      return x.t === 'prim' && x.v !== undefined ? [[k, String(x.v)]] : [];
    });
    if (isTrue(field(o, 'includeHidden'))) states.push(['include-hidden', 'true']);
    return byRole(
      h.text(a ?? UNDEF),
      isSet(n) ? textOr(h, n) : undefined,
      isTrue(field(o, 'exact')),
      states,
    );
  }
  if (name === 'locator') {
    if (a?.t === 'loc') return filtered(h, a.loc, o);
    return filtered(h, bySelector(h.text(a ?? UNDEF)), o);
  }
  return undefined;
}

// ---- actions ----

const HARMLESS = new Set([
  'waitForLoadState',
  'screenshot',
  'scrollIntoViewIfNeeded',
  'pause',
  'bringToFront',
  'highlight',
  'close',
  'setDefaultTimeout',
  'setDefaultNavigationTimeout',
  'waitForNavigation',
]);
const EVENT_WAITS = new Set(['waitForResponse', 'waitForRequest', 'waitForFunction']);

/** Options that change what an action does; the others (timeout, noWaitAfter...) do not matter. */
function checkOptions(h: Host, o: V | undefined): void {
  if (o?.t !== 'obj') return;
  const button = field(o, 'button');
  if (isSet(button) && !(button.t === 'prim' && button.v === 'left'))
    fail('FlowTest clicks with the left mouse button only.');
  if (isSet(field(o, 'modifiers'))) fail('FlowTest cannot hold a key while clicking.');
  if (num(field(o, 'clickCount')) === 2) fail('FlowTest has no double click step.');
  if (isTrue(field(o, 'force')))
    h.changed(
      '"force" is left out: FlowTest waits until the element can be used, as a person would.',
    );
  if (isSet(field(o, 'position'))) h.changed('FlowTest clicks the middle of the element.');
  if (isTrue(field(o, 'trial'))) fail('A trial action does nothing, so there is no step for it.');
}

const SECRET = /passw|pwd|secret|token|\bpin\b|otp|cvv|cvc/i;

function click(h: Host, f: Found): V {
  const r = h.rec();
  const target = toTarget(f);
  if (r.download && !r.download.step) {
    const step = r.add({ type: 'downloadFile', target });
    if (step.type === 'downloadFile') r.download.step = step;
    delete r.download;
  } else r.add({ type: 'click', target });
  return UNDEF;
}

function fillIn(h: Host, f: Found, v: V | undefined): V {
  const value = h.text(v ?? UNDEF);
  if (value && !value.includes('{{') && SECRET.test(`${f.sel} ${f.desc}`))
    h.changed(
      'This types a password or secret as plain text. Save it in the environment and use {{password}} instead.',
    );
  h.rec().add({ type: 'fill', target: toTarget(f), value });
  return UNDEF;
}

function choose(h: Host, f: Found, v: V | undefined): V {
  const label = field(v, 'label');
  const value = field(v, 'value');
  if (isSet(label)) {
    h.rec().add({ type: 'select', target: toTarget(f), option: h.text(label) });
    return UNDEF;
  }
  if (v?.t === 'arr') {
    if (v.items.length !== 1) fail('FlowTest chooses one option at a time.');
    return choose(h, f, v.items[0]);
  }
  if (v?.t === 'obj' && !isSet(value))
    fail('FlowTest chooses an option by its visible text, not by its number.');
  h.rec().add({
    type: 'select',
    target: toTarget(f),
    option: h.text(isSet(value) ? value : (v ?? UNDEF)),
  });
  h.changed(
    'FlowTest chooses an option by its visible text. If this is the hidden value, change it.',
  );
  return UNDEF;
}

function upload(h: Host, f: Found, v: V | undefined): V {
  const file = v?.t === 'arr' && v.items.length === 1 ? v.items[0] : v;
  const name = field(file, 'name');
  const buffer = field(file, 'buffer');
  if (isSet(name) && buffer.t === 'prim' && typeof buffer.v === 'string') {
    const mime = field(file, 'mimeType');
    h.rec().add({
      type: 'uploadFile',
      target: toTarget(f),
      file: {
        name: h.text(name),
        content: buffer.v,
        ...(isSet(mime) ? { mimeType: h.text(mime) } : {}),
      },
    });
    return UNDEF;
  }
  return fail(
    'The file itself is not in the test. Add an "Upload file" step here and choose the file.',
  );
}

function press(h: Host, key: V | undefined, f?: Found): V {
  h.rec().add({
    type: 'pressKey',
    key: h.text(key ?? UNDEF),
    ...(f ? { target: toTarget(f) } : {}),
  });
  return UNDEF;
}

function read(h: Host, what: ReadKind, loc?: Found, not = false): V {
  const r = h.rec();
  const v: V = { t: 'read', what, name: '', owner: r, ...(loc ? { loc } : {}), not };
  if ((what === 'text' || what === 'value') && loc) {
    v.name = r.freeName(h.hint());
    r.add({ type: 'saveValue', target: toTarget(loc), name: v.name, source: what }, false);
  }
  return v;
}

function waitFor(h: Host, f: Found, o: V | undefined): V {
  const state = field(o, 'state');
  const s = state.t === 'prim' ? state.v : undefined;
  if (s === 'hidden' || s === 'detached')
    h.rec().add({ type: 'assertHidden', target: toTarget(f) });
  else {
    if (s === 'attached')
      h.changed('This waits until the element can be seen, not only until it exists.');
    h.rec().add({ type: 'waitFor', target: toTarget(f) });
  }
  return UNDEF;
}

/** Methods an element has; the page has the same ones with a selector in front. */
function act(h: Host, name: string, f: Found, args: V[]): V | undefined {
  const [a, b] = args;
  switch (name) {
    case 'click':
      checkOptions(h, a);
      return click(h, f);
    case 'tap':
      h.changed('A tap comes over as a click, which is a tap when the test runs as a phone.');
      return click(h, f);
    case 'dblclick':
      return fail('FlowTest has no double click step.');
    case 'fill':
      return fillIn(h, f, a);
    case 'type':
    case 'pressSequentially':
      h.changed('The text is filled in at once, not key by key, and replaces what was there.');
      return fillIn(h, f, a);
    case 'clear':
      return fillIn(h, f, prim(''));
    case 'press':
      return press(h, a, f);
    case 'check':
    case 'uncheck':
      checkOptions(h, a);
      h.rec().add({ type: 'check', target: toTarget(f), checked: name === 'check' });
      return UNDEF;
    case 'setChecked':
      if (a?.t !== 'prim')
        return fail('Whether to tick the box is only known while the test runs.');
      h.rec().add({ type: 'check', target: toTarget(f), checked: !!a.v });
      return UNDEF;
    case 'hover':
      h.rec().add({ type: 'hover', target: toTarget(f) });
      return UNDEF;
    case 'selectOption':
      return choose(h, f, a);
    case 'setInputFiles':
      return upload(h, f, a);
    case 'textContent':
    case 'innerText':
      return read(h, 'text', f);
    case 'inputValue':
      return read(h, 'value', f);
    case 'isVisible':
      return read(h, 'visible', f);
    case 'isHidden':
      return read(h, 'visible', f, true);
    case 'isChecked':
      return read(h, 'checked', f);
    case 'isEnabled':
      return read(h, 'enabled', f);
    case 'isDisabled':
      return read(h, 'enabled', f, true);
    case 'dragTo':
      if (a?.t !== 'loc') return fail('Drag and drop needs the element to drop on.');
      h.rec().add({ type: 'dragDrop', target: toTarget(f), to: toTarget(a.loc) });
      return UNDEF;
    case 'dragAndDrop':
      return fail('Use locator.dragTo(...) so the two elements can be told apart.');
    case 'evaluate':
    case 'evaluateAll':
    case 'evaluateHandle':
      return fail(
        'This runs its own code inside the page. A custom step (Runs, Create steps and checks) can do it.',
      );
    case 'focus':
    case 'blur':
    case 'dispatchEvent':
      return fail(`FlowTest has no "${name}" step.`);
    default:
      void b;
      return undefined;
  }
}

export function onLocator(h: Host, f: Found, name: string, args: V[]): V {
  const [a] = args;
  if (HARMLESS.has(name)) return UNDEF;
  const child = find(h, name, args);
  if (child) return { t: 'loc', loc: inside(f, child) };
  switch (name) {
    case 'first':
      return { t: 'loc', loc: nth(f, 0) };
    case 'last':
      return { t: 'loc', loc: nth(f, -1) };
    case 'nth': {
      const n = num(a);
      return n === undefined
        ? fail('Which of the elements to use is only known while the test runs.')
        : { t: 'loc', loc: nth(f, n) };
    }
    case 'filter':
      return { t: 'loc', loc: filtered(h, f, a) };
    case 'and':
      return a?.t === 'loc'
        ? { t: 'loc', loc: and(f, a.loc.sel) }
        : fail('This could not be read.');
    case 'or':
      return a?.t === 'loc' ? { t: 'loc', loc: or(f, a.loc) } : fail('This could not be read.');
    case 'frameLocator':
      return { t: 'frame', ...enterFrame(inside(f, bySelector(h.text(a ?? UNDEF)))) };
    case 'contentFrame':
      return { t: 'frame', ...enterFrame(f) };
    case 'count':
      return read(h, 'count', f);
    case 'waitFor':
      return waitFor(h, f, a);
    case 'describe':
      return { t: 'loc', loc: f };
    case 'all':
    case 'allTextContents':
    case 'allInnerTexts':
      return fail(
        'How many elements there are is only known while the test runs, so they cannot be gone through one by one.',
      );
    case 'getAttribute':
      return unknown('FlowTest cannot keep an attribute of an element.');
  }
  return act(h, name, f, args) ?? fail(`FlowTest has no step for "${name}".`);
}

export function onFrame(h: Host, f: { sel: string; desc: string }, name: string, args: V[]): V {
  const child = find(h, name, args);
  if (child) return { t: 'loc', loc: inside(f, child) };
  if (name === 'frameLocator')
    return { t: 'frame', ...enterFrame(inside(f, bySelector(h.text(args[0] ?? UNDEF)))) };
  return fail(`FlowTest has no step for "${name}" on a frame.`);
}

export function address(url: string): string {
  if (/^(\{\{|https?:\/\/)/i.test(url)) return url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) fail('FlowTest opens web addresses (http and https) only.');
  return `{{baseUrl}}${url.startsWith('/') || !url ? '' : '/'}${url.replace(/^\.\//, '')}`;
}

function checkUrl(h: Host, v: V | undefined): void {
  const add = (url: string, match: 'contains' | 'equals') =>
    h.rec().add({ type: 'assertUrl', url, match });
  if (v?.t === 'regex') {
    const p = plainRegex(v.source);
    if (!p) fail('FlowTest checks if the address contains or equals a text, not a pattern.');
    if (p.start || p.end)
      h.changed('The check is "contains", so it does not look at the start or end of the address.');
    add(p.text, 'contains');
    return;
  }
  if (v?.t === 'fn') fail('This checks the address with its own code.');
  const url = h.text(v ?? UNDEF);
  if (url.includes('*')) {
    const part = url.replace(/^\*+/, '').replace(/\*+$/, '');
    if (!part || part === '/' || part.includes('*'))
      fail('FlowTest checks if the address contains or equals a text, not a pattern.');
    add(part, 'contains');
    return;
  }
  add(address(url), 'equals');
}

export function onPage(h: Host, name: string, args: V[]): V {
  const [a, b] = args;
  if (HARMLESS.has(name)) return UNDEF;
  if (EVENT_WAITS.has(name)) {
    h.changed('FlowTest waits for the page by itself, so this wait is left out.');
    return unknown('FlowTest cannot look at the requests a page sends.');
  }
  const child = find(h, name, args);
  if (child) return { t: 'loc', loc: child };
  switch (name) {
    case 'goto':
      h.rec().add({ type: 'navigate', url: address(h.text(a ?? UNDEF)) });
      return unknown('FlowTest does not keep the answer of a page that was opened.');
    case 'frameLocator':
      return { t: 'frame', ...enterFrame(bySelector(h.text(a ?? UNDEF))) };
    case 'waitForTimeout': {
      const ms = num(a);
      if (ms === undefined) return fail('How long to wait is only known while the test runs.');
      h.rec().add({
        type: 'waitFor',
        milliseconds: Math.min(120_000, Math.max(0, Math.round(ms))),
      });
      return UNDEF;
    }
    case 'waitForURL':
      checkUrl(h, a);
      return UNDEF;
    case 'waitForSelector':
      return waitFor(h, bySelector(h.text(a ?? UNDEF)), b);
    case 'waitForEvent':
      if (a?.t === 'prim' && a.v === 'download') {
        const d: V = { t: 'download' };
        h.rec().download = d;
        return d;
      }
      if (a?.t === 'prim' && (a.v === 'popup' || a.v === 'page'))
        return fail('FlowTest works in one browser tab and cannot follow a new tab or window.');
      return fail('FlowTest cannot wait for this browser event.');
    case 'on':
    case 'once':
      return a?.t === 'prim' && a.v === 'dialog'
        ? fail(
            'FlowTest has no step for browser messages (alert, confirm, prompt); it closes them by itself.',
          )
        : fail('FlowTest cannot listen to browser events.');
    case 'url':
      return read(h, 'url');
    case 'title':
      return read(h, 'title');
    case 'reload':
    case 'goBack':
    case 'goForward':
      return fail(
        'FlowTest has no step to reload or go back. Add a "Go to" step with the address.',
      );
    case 'route':
    case 'unroute':
      return fail('FlowTest cannot fake or block the requests of a page.');
    case 'setViewportSize':
      return fail('The screen size is chosen when the test is run, not in the test.');
    case 'context':
      return { t: 'context' };
    case 'dragAndDrop':
      h.rec().add({
        type: 'dragDrop',
        target: toTarget(bySelector(h.text(a ?? UNDEF))),
        to: toTarget(bySelector(h.text(b ?? UNDEF))),
      });
      return UNDEF;
    case 'addInitScript':
    case 'evaluate':
    case 'evaluateHandle':
    case 'addStyleTag':
    case 'addScriptTag':
      return fail(
        'This runs its own code inside the page. A custom step (Runs, Create steps and checks) can do it.',
      );
  }
  // The older page.click('#save') form.
  if (a && (a.t === 'prim' || a.t === 'env' || a.t === 'gen')) {
    const done = act(h, name, bySelector(h.text(a)), args.slice(1));
    if (done) return done;
  }
  return fail(`FlowTest has no step for "page.${name}".`);
}

export function onKeyboard(h: Host, name: string, args: V[]): V {
  if (name === 'press') return press(h, args[0]);
  return fail('FlowTest types into a chosen field. Add a "Fill" step instead.');
}

// ---- API requests ----

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch'];

export function toJson(h: Host, v: V): string {
  if (v.t === 'obj')
    return `{${[...v.m]
      .filter(([, x]) => isSet(x))
      .map(([k, x]) => `${JSON.stringify(k)}:${toJson(h, x)}`)
      .join(',')}}`;
  if (v.t === 'arr') return `[${v.items.map((x) => toJson(h, x)).join(',')}]`;
  if (v.t === 'prim') return JSON.stringify(v.v ?? null);
  return JSON.stringify(h.text(v));
}

const pairs = (h: Host, v: V) =>
  v.t === 'obj'
    ? [...v.m].filter(([, x]) => isSet(x)).map(([name, x]) => ({ name, value: h.text(x) }))
    : [];

export function onRequest(h: Host, name: string, args: V[]): V {
  if (!METHODS.includes(name)) return fail(`FlowTest has no step for "request.${name}".`);
  const [url, o] = args;
  if (isSet(field(o, 'multipart'))) return fail('FlowTest API steps cannot send files.');
  const method = name === 'fetch' ? field(o, 'method') : prim(name);
  const data = field(o, 'data');
  const form = field(o, 'form');
  const r = h.rec();
  const step = r.add({
    type: 'apiRequest',
    method: (isSet(method) ? h.text(method) : 'get').toUpperCase() as 'GET',
    url: h.text(url ?? UNDEF),
    headers: pairs(h, field(o, 'headers')),
    query: pairs(h, field(o, 'params')),
    ...(isSet(form)
      ? {
          body: {
            kind: 'form' as const,
            content: pairs(h, form)
              .map((p) => `${p.name}=${p.value}`)
              .join('\n'),
          },
        }
      : isSet(data)
        ? {
            body:
              data.t === 'obj' || data.t === 'arr'
                ? { kind: 'json' as const, content: toJson(h, data) }
                : { kind: 'text' as const, content: h.text(data) },
          }
        : {}),
  });
  r.lastRequest = step;
  return step.type === 'apiRequest' ? { t: 'response', step, owner: r } : UNDEF;
}

export function onResponse(h: Host, v: Extract<V, { t: 'response' }>, name: string): V {
  switch (name) {
    case 'status':
      return { t: 'status', of: v };
    case 'ok':
      return { t: 'ok', of: v };
    case 'json':
      return { t: 'json', of: v, path: '$' };
    case 'dispose':
      return UNDEF;
    case 'text':
      return { t: 'json', of: v, path: '' };
    default:
      return fail(`FlowTest cannot use "${name}" of an API answer.`);
  }
}

export const jsonAt = (v: Extract<V, { t: 'json' }>, key: string): V => ({
  ...v,
  path: /^\d+$/.test(key)
    ? `${v.path}[${key}]`
    : /^[A-Za-z_]\w*$/.test(key)
      ? `${v.path}.${key}`
      : `${v.path}["${key.replace(/"/g, '')}"]`,
});

/** Keeps a value of an answer as a {{variable}} on the request step that got it. */
export function keepJson(h: Host, v: Extract<V, { t: 'json' | 'status' }>): string {
  const r = h.rec();
  if (v.of.owner !== r)
    fail('This value comes from another test. FlowTest runs each test on its own.');
  const want: Extract<Step, { type: 'apiRequest' }>['save'][number] =
    'path' in v
      ? { variable: '', from: 'jsonPath', path: v.path }
      : { variable: '', from: 'status', path: '' };
  const saves = v.of.step.save;
  const had = saves.find((s) => s.from === want.from && s.path === want.path);
  if (had) return `{{${had.variable}}}`;
  if (saves.length >= 20) fail('One API step can keep 20 values at most.');
  const last = 'path' in v ? /(\w+)\W*$/.exec(v.path)?.[1] : 'status';
  want.variable = r.freeName(safeName(last ?? '', 'value'));
  saves.push(want);
  return `{{${want.variable}}}`;
}

// ---- checks ----

const compareCount = (h: Host, loc: Found, name: string, n: number, not: boolean): V => {
  const add = (compare: 'equals' | 'atLeast' | 'atMost', count: number) => {
    h.rec().add({ type: 'assertCount', target: toTarget(loc), compare, count: Math.max(0, count) });
    return UNDEF;
  };
  if (not) {
    if (n === 0 && ['toBe', 'toEqual', 'toHaveCount'].includes(name)) return add('atLeast', 1);
    return fail('FlowTest cannot check that a number of elements is not a given number.');
  }
  switch (name) {
    case 'toBe':
    case 'toEqual':
    case 'toStrictEqual':
    case 'toHaveCount':
      return add('equals', n);
    case 'toBeGreaterThan':
      return add('atLeast', Math.floor(n) + 1);
    case 'toBeGreaterThanOrEqual':
      return add('atLeast', Math.ceil(n));
    case 'toBeLessThan':
      return add('atMost', Math.ceil(n) - 1);
    case 'toBeLessThanOrEqual':
      return add('atMost', Math.floor(n));
    default:
      return fail(`FlowTest has no check like "${name}".`);
  }
};

/** A check no FlowTest step has, said as "exactly one element is there that is like this". */
function one(h: Host, f: Found, sentence: string): V {
  h.rec().add({
    type: 'assertCount',
    target: toTarget(f),
    compare: 'equals',
    count: 1,
    note: sentence.slice(0, 300),
  });
  return UNDEF;
}
const cssValue = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;

function checkText(h: Host, f: Found, v: V | undefined, exact: boolean, not: boolean): V {
  if (v?.t === 'arr') {
    if (not) return fail('FlowTest cannot check that a list is not there.');
    if (exact) compareCount(h, f, 'toBe', v.items.length, false);
    v.items.forEach((x, i) => checkText(h, nth(f, i), x, exact, false));
    return UNDEF;
  }
  const x = textOr(h, v);
  if (not) {
    if (exact && typeof x === 'string')
      h.changed('The check is "does not contain", which is stricter than "is not equal to".');
    return one(h, withText(f, x, true), `Check that ${f.desc} does not have ${say(x)}`);
  }
  if (typeof x === 'string') {
    h.rec().add({
      type: 'assertText',
      target: toTarget(f),
      text: x,
      match: exact ? 'equals' : 'contains',
    });
    return UNDEF;
  }
  const p = x.flags.includes('i') ? undefined : plainRegex(x.source);
  if (p && p.start === p.end) {
    h.rec().add({
      type: 'assertText',
      target: toTarget(f),
      text: p.text,
      match: p.start ? 'equals' : 'contains',
    });
    return UNDEF;
  }
  return one(h, withText(f, x), `Check that ${f.desc} has text like ${say(x)}`);
}

function checkTitle(h: Host, v: V | undefined, exact: boolean, not: boolean): V {
  const x = textOr(h, v);
  const p = typeof x === 'string' ? undefined : plainRegex(x.source);
  if (typeof x !== 'string' && (!p || p.start !== p.end))
    return fail('FlowTest checks if the title is or contains a text, not a pattern.');
  const text = typeof x === 'string' ? x : p!.text;
  const whole = typeof x === 'string' ? exact : p!.start;
  // A case-insensitive pattern keeps the older check, which can ignore case; the title step cannot.
  if (!not && !(typeof x !== 'string' && x.flags.includes('i'))) {
    h.rec().add({ type: 'assertTitle', text, match: whole ? 'equals' : 'contains' });
    return UNDEF;
  }
  const words = not ? (whole ? 'is not' : 'does not contain') : whole ? 'is' : 'contains';
  h.rec().add({
    type: 'assertCount',
    target: toTarget(titleLike(text, whole, typeof x !== 'string' && x.flags.includes('i'))),
    compare: 'equals',
    count: not ? 0 : 1,
    note: `Check that the page title ${words} "${text}"`.slice(0, 300),
  });
  return UNDEF;
}

function checkLocator(h: Host, f: Found, name: string, args: V[], not: boolean): V {
  const [a, b] = args;
  const target = () => toTarget(f);
  const flag = (key: string) =>
    field(a, key).t === 'prim' && !isTrue(field(a, key)) && isSet(field(a, key)) ? !not : not;
  switch (name) {
    case 'toBeVisible':
      h.rec().add({ type: flag('visible') ? 'assertHidden' : 'assertVisible', target: target() });
      return UNDEF;
    case 'toBeHidden':
      h.rec().add({ type: not ? 'assertVisible' : 'assertHidden', target: target() });
      return UNDEF;
    case 'toBeAttached':
      return compareCount(h, f, flag('attached') ? 'toHaveCount' : 'toBeGreaterThan', 0, false);
    case 'toBeEnabled':
    case 'toBeDisabled':
      h.rec().add({
        type: 'assertDisabled',
        target: target(),
        state: (name === 'toBeDisabled' ? !not : flag('enabled')) ? 'disabled' : 'enabled',
      });
      return UNDEF;
    case 'toHaveText':
      return checkText(h, f, a, true, not);
    case 'toContainText':
      return checkText(h, f, a, false, not);
    case 'toHaveCount': {
      const n = num(a);
      return n === undefined
        ? fail('How many elements to expect is only known while the test runs.')
        : compareCount(h, f, name, n, not);
    }
    case 'toHaveValue':
      if (a?.t === 'regex' || not)
        return fail('FlowTest checks that a field holds an exact value, nothing else.');
      h.rec().add({ type: 'assertValue', target: target(), value: h.text(a ?? UNDEF) });
      return UNDEF;
    case 'toBeChecked': {
      const off = flag('checked');
      return one(
        h,
        and(f, off ? ':not(:checked)' : ':checked'),
        `Check that ${f.desc} is ${off ? 'not ' : ''}ticked`,
      );
    }
    case 'toBeFocused':
      return one(
        h,
        and(f, not ? ':not(:focus)' : ':focus'),
        `Check that ${f.desc} is ${not ? 'not ' : ''}focused`,
      );
    case 'toBeEmpty':
      if (not) return fail('FlowTest has no "is not empty" check.');
      h.rec().add({ type: 'assertText', target: target(), text: '', match: 'equals' });
      return UNDEF;
    case 'toHaveId':
    case 'toHaveAttribute': {
      const attr = name === 'toHaveId' ? 'id' : h.text(a ?? UNDEF);
      const value = name === 'toHaveId' ? a : b;
      if (!/^[A-Za-z_][\w:.-]*$/.test(attr)) return fail('That attribute name could not be read.');
      const key = attr.replace(/[:.]/g, '\\$&');
      let css = `[${key}]`;
      let words = `has the attribute ${attr}`;
      if (value && isSet(value) && !(value.t === 'obj')) {
        if (value.t === 'regex') {
          const p = plainRegex(value.source);
          if (!p) return fail('FlowTest cannot check an attribute against a pattern.');
          const op = p.start && p.end ? '=' : p.start ? '^=' : p.end ? '$=' : '*=';
          css = `[${key}${op}${cssValue(p.text)}${value.flags.includes('i') ? ' i' : ''}]`;
          words = `has ${attr} like "${p.text}"`;
        } else {
          const text = h.text(value);
          css = `[${key}=${cssValue(text)}]`;
          words = `has ${attr} "${text}"`;
        }
      }
      return not
        ? one(h, and(f, `:not(${css})`), `Check that it is not true that ${f.desc} ${words}`)
        : one(h, and(f, css), `Check that ${f.desc} ${words}`);
    }
    case 'toHaveClass':
    case 'toContainClass': {
      const p = a?.t === 'regex' ? plainRegex(a.source) : undefined;
      if (a?.t === 'arr' || (a?.t === 'regex' && !p))
        return fail('FlowTest cannot check these classes.');
      const css = p
        ? `[class*=${cssValue(p.text)}]`
        : name === 'toHaveClass'
          ? `[class=${cssValue(h.text(a ?? UNDEF))}]`
          : h
              .text(a ?? UNDEF)
              .split(/\s+/)
              .filter(Boolean)
              .map((c) => `[class~=${cssValue(c)}]`)
              .join('');
      return one(
        h,
        and(f, not ? `:not(${css})` : css),
        `Check that ${f.desc} ${not ? 'does not have' : 'has'} the class ${p ? p.text : h.text(a ?? UNDEF)}`,
      );
    }
    case 'toHaveScreenshot':
    case 'toMatchSnapshot':
    case 'toMatchAriaSnapshot':
      return fail('FlowTest does not compare pictures or snapshots.');
    default:
      return fail(`FlowTest has no check like "${name}".`);
  }
}

function apiCheck(
  h: Host,
  v: Extract<V, { t: 'response' }>,
  check: Omit<Extract<Step, { type: 'apiAssert' }>, 'id' | 'type' | 'note'>,
): V {
  const r = h.rec();
  if (r.lastRequest !== v.step)
    fail(
      'FlowTest checks the answer of the latest API request. Move this check right after its request.',
    );
  r.add({ type: 'apiAssert', ...check });
  return UNDEF;
}

function checkJson(
  h: Host,
  v: Extract<V, { t: 'json' }>,
  name: string,
  args: V[],
  not: boolean,
): V {
  const [a, b] = args;
  const go = (
    compare: Extract<Step, { type: 'apiAssert' }>['compare'],
    expected = '',
    path = v.path,
  ) => apiCheck(h, v.of, { check: 'jsonPath', path, compare, expected });
  const same = (x: V, path = v.path): V => {
    if (x.t === 'obj' && !not) {
      for (const [k, y] of x.m) same(y, (jsonAt({ ...v, path }, k) as typeof v).path);
      return UNDEF;
    }
    if (x.t === 'arr' && !not) {
      go('lengthEquals', String(x.items.length), path);
      x.items.forEach((y, i) => same(y, `${path}[${String(i)}]`));
      return UNDEF;
    }
    if (!isSet(x)) return go(not ? 'exists' : 'notExists', '', path);
    return go(not ? 'notEquals' : 'equals', h.text(x), path);
  };
  switch (name) {
    case 'toBe':
    case 'toEqual':
    case 'toStrictEqual':
    case 'toMatchObject':
      return same(a ?? UNDEF);
    case 'toBeDefined':
    case 'toBeTruthy':
    case 'toBeNull':
    case 'toBeUndefined': {
      const there = (name === 'toBeDefined' || name === 'toBeTruthy') !== not;
      return go(there ? 'exists' : 'notExists');
    }
    case 'toHaveProperty': {
      const path = h
        .text(a ?? UNDEF)
        .split('.')
        .reduce((p, k) => (jsonAt({ ...v, path: p }, k) as typeof v).path, v.path);
      return isSet(b) && !not ? same(b, path) : go(not ? 'notExists' : 'exists', '', path);
    }
  }
  if (not) return fail(`FlowTest has no "not ${name}" check for an API answer.`);
  switch (name) {
    case 'toContain':
      return go('contains', h.text(a ?? UNDEF));
    case 'toHaveLength':
      return go('lengthEquals', h.text(a ?? UNDEF));
    case 'toBeGreaterThan':
      return go('greaterThan', h.text(a ?? UNDEF));
    case 'toBeLessThan':
      return go('lessThan', h.text(a ?? UNDEF));
    case 'toMatch':
      return a?.t === 'regex' ? go('matches', a.source) : go('contains', h.text(a ?? UNDEF));
    default:
      return fail(`FlowTest has no check like "${name}" for an API answer.`);
  }
}

const EQUAL = new Set(['toBe', 'toEqual', 'toStrictEqual']);

export function onExpect(h: Host, subject: V, name: string, args: V[], not: boolean): V {
  const [a] = args;
  const truth =
    name === 'toBeTruthy'
      ? true
      : name === 'toBeFalsy'
        ? false
        : EQUAL.has(name) && a?.t === 'prim' && typeof a.v === 'boolean'
          ? a.v
          : undefined;
  switch (subject.t) {
    case 'loc':
      return checkLocator(h, subject.loc, name, args, not);
    case 'page':
      if (name === 'toHaveTitle') return checkTitle(h, a, true, not);
      if (name === 'toHaveURL') {
        if (not) return fail('FlowTest has no check that the address is not something.');
        checkUrl(h, a);
        return UNDEF;
      }
      return fail('FlowTest does not compare pictures or snapshots.');
    case 'read': {
      if (subject.owner !== h.rec())
        return fail('This value comes from another test. FlowTest runs each test on its own.');
      const f = subject.loc;
      if (subject.what === 'url') {
        if (not) return fail('FlowTest has no check that the address is not something.');
        if (EQUAL.has(name)) checkUrl(h, a);
        else if (name === 'toContain' || name === 'toMatch')
          checkUrl(h, a?.t === 'regex' ? a : prim(`*${h.text(a ?? UNDEF)}*`));
        else return fail(`FlowTest has no check like "${name}" for the address.`);
        return UNDEF;
      }
      if (subject.what === 'title') {
        if (EQUAL.has(name)) return checkTitle(h, a, true, not);
        if (name === 'toContain' || name === 'toMatch') return checkTitle(h, a, false, not);
      }
      if (!f) break;
      if (subject.what === 'count') {
        const n = num(a);
        if (truth !== undefined)
          return compareCount(h, f, truth !== not ? 'toBeGreaterThan' : 'toBe', 0, false);
        return n === undefined
          ? fail('How many elements to expect is only known while the test runs.')
          : compareCount(h, f, name, n, not);
      }
      if (subject.what === 'visible' || subject.what === 'checked' || subject.what === 'enabled') {
        if (truth === undefined) return fail(`FlowTest has no check like "${name}" for this.`);
        const yes = (truth !== not) !== !!subject.not;
        return checkLocator(
          h,
          f,
          { visible: 'toBeVisible', checked: 'toBeChecked', enabled: 'toBeEnabled' }[subject.what],
          [],
          !yes,
        );
      }
      if (EQUAL.has(name))
        return subject.what === 'value'
          ? checkLocator(h, f, 'toHaveValue', args, not)
          : checkText(h, f, a, true, not);
      if ((name === 'toContain' || name === 'toMatch') && subject.what === 'text')
        return checkText(h, f, a, false, not);
      return fail(`FlowTest has no check like "${name}" for a text.`);
    }
    case 'cond': {
      if (truth === undefined) break;
      const { kind, text, target } = subject.condition;
      const yes = (truth !== not) !== subject.not;
      if (kind === 'urlContains' && yes) checkUrl(h, prim(`*${text}*`));
      else if (kind === 'textContains' && target)
        h.rec().add(
          yes
            ? { type: 'assertText', target, text, match: 'contains' }
            : fail('FlowTest has no check that this text is not there.'),
        );
      else break;
      return UNDEF;
    }
    case 'response':
      if (name === 'toBeOK')
        return not
          ? apiCheck(h, subject, {
              check: 'status',
              path: '',
              compare: 'inRange',
              expected: '400-599',
            })
          : apiCheck(h, subject, {
              check: 'status',
              path: '',
              compare: 'inRange',
              expected: '200-299',
            });
      break;
    case 'ok':
      if (truth !== undefined) return onExpect(h, subject.of, 'toBeOK', [], truth === not);
      break;
    case 'status':
      if (EQUAL.has(name))
        return apiCheck(h, subject.of, {
          check: 'status',
          path: '',
          compare: not ? 'notEquals' : 'equals',
          expected: h.text(a ?? UNDEF),
        });
      if (!not && (name === 'toBeLessThan' || name === 'toBeGreaterThan'))
        return apiCheck(h, subject.of, {
          check: 'status',
          path: '',
          compare: name === 'toBeLessThan' ? 'lessThan' : 'greaterThan',
          expected: h.text(a ?? UNDEF),
        });
      break;
    case 'json':
      return checkJson(h, subject, name, args, not);
    case 'downloadName': {
      const step = subject.of.step;
      if (!step) return fail('The click that starts this download was not found.');
      if (not) return fail('FlowTest checks what a file name is, not what it is not.');
      if (a?.t === 'regex') {
        const ext = /^(?:\.[*+])?\\\.(\w+)\$$/.exec(a.source)?.[1];
        const p = plainRegex(a.source);
        if (ext) step.extension = ext;
        else if (p) step.fileName = p.text;
        else return fail('FlowTest checks a file name by its text or ending, not by a pattern.');
        return UNDEF;
      }
      step.fileName = h.text(a ?? UNDEF);
      step.fileNameMatch = EQUAL.has(name) ? 'equals' : 'contains';
      return UNDEF;
    }
    case 'download':
      return UNDEF;
    case 'unknown':
      return fail(subject.why);
    case 'prim':
      return fail('This compares values inside the test code, not something on the page.');
  }
  return fail(`FlowTest cannot check this with "${name}".`);
}

/** The condition of an If step for something read from the page; `not` means the branches swap. */
export function condition(h: Host, v: V): { condition: Condition; not: boolean } | undefined {
  if (v.t === 'cond') return { condition: v.condition, not: v.not };
  if (v.t !== 'read' || v.owner !== h.rec() || !v.loc) return undefined;
  const visible = (loc: Found): Condition => ({ kind: 'visible', target: toTarget(loc), text: '' });
  if (v.what === 'visible')
    return v.not
      ? { condition: { ...visible(v.loc), kind: 'notVisible' }, not: false }
      : { condition: visible(v.loc), not: false };
  if (v.what === 'checked')
    return {
      condition: visible(and(v.loc, ':checked', `${v.loc.desc} when ticked`)),
      not: !!v.not,
    };
  if (v.what === 'count') return { condition: visible(v.loc), not: !!v.not };
  return undefined;
}

/** `page.url().includes('x')` and `text.includes('x')`: a question only the running test can answer. */
export function includes(h: Host, v: Extract<V, { t: 'read' }>, part: V | undefined): V {
  const text = h.text(part ?? UNDEF);
  if (v.what === 'url')
    return { t: 'cond', condition: { kind: 'urlContains', text }, not: false, owner: v.owner };
  if (v.what === 'text' && v.loc)
    return {
      t: 'cond',
      condition: { kind: 'textContains', target: toTarget(v.loc), text },
      not: false,
      owner: v.owner,
    };
  return fail('This compares values inside the test code, not something on the page.');
}
