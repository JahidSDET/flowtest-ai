import type { Locator } from '@flowtest/test-format';

/** How to find an element, best first. Only ways that match exactly one element are kept. */
export type Target = { description: string; locators: Locator[] };

const ROLE_BY_TAG: Record<string, string> = {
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
  nav: 'navigation',
  table: 'table',
  li: 'listitem',
  option: 'option',
};
const ROLE_BY_INPUT: Record<string, string> = {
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
/** Roles whose name can come from the text inside the element. */
const NAME_FROM_CONTENT = new Set([
  'button',
  'link',
  'heading',
  'option',
  'tab',
  'menuitem',
  'listitem',
]);

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export function roleOf(el: Element): string | null {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit.split(' ')[0] ?? null;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    return ROLE_BY_INPUT[type] ?? 'textbox';
  }
  if (tag === 'a' && !el.hasAttribute('href')) return null;
  return ROLE_BY_TAG[tag] ?? null;
}

function labelText(el: Element): string {
  const doc = el.ownerDocument;
  const id = el.getAttribute('id');
  const parts: string[] = [];
  if (id) {
    for (const l of doc.querySelectorAll('label')) {
      if (l.getAttribute('for') === id) parts.push(clean(l.textContent));
    }
  }
  const wrap = el.closest('label');
  if (wrap && !parts.length) parts.push(clean(wrap.textContent));
  return clean(parts.join(' '));
}

/** A simplified accessible name: aria-label, aria-labelledby, label, own text, alt, title, placeholder. */
export function accessibleName(el: Element): string {
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const text = by
      .split(/\s+/)
      .map((id) => clean(el.ownerDocument.getElementById(id)?.textContent))
      .join(' ');
    if (clean(text)) return clean(text);
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type)) {
      return clean(el.getAttribute('value')) || (type === 'submit' ? 'Submit' : '');
    }
    if (type === 'image') return clean(el.getAttribute('alt'));
  }
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    return (
      labelText(el) || clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder'))
    );
  }
  if (tag === 'img') return clean(el.getAttribute('alt'));
  const role = roleOf(el);
  if (role && NAME_FROM_CONTENT.has(role)) {
    return clean(el.textContent) || clean(el.getAttribute('title'));
  }
  return clean(el.getAttribute('title'));
}

const DEFAULT_TEST_ID_ATTR = 'data-testid';
/** Other attributes teams use for test ids. Only the project's own attribute is Playwright's test id. */
const TEST_ID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];
const cssString = (v: string) => `"${v.replace(/["\\]/g, '\\$&')}"`;

/** Playwright's rule for role names, labels, placeholders, alt text, titles and text: case-insensitive "contains", or the whole string when `exact`. */
const matches = (actual: string, wanted: string, exact: boolean) =>
  exact ? actual === wanted : actual.toLowerCase().includes(wanted.toLowerCase());

const SKIP_TEXT = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noscript']);

function* all(doc: Document): Generator<Element> {
  yield* doc.querySelectorAll('*');
}

/** Names a label locator can match: the label text and aria-label. */
function labelsOf(el: Element): string[] {
  const tag = el.tagName.toLowerCase();
  const control = tag === 'input' || tag === 'select' || tag === 'textarea';
  return [control ? labelText(el) : '', clean(el.getAttribute('aria-label'))].filter(Boolean);
}

/** Playwright's getByText: the smallest elements whose text matches, not their parents. */
function textMatches(doc: Document, value: string, exact: boolean): Element[] {
  const ok = (e: Element) => matches(clean(e.textContent), value, exact);
  const out: Element[] = [];
  for (const e of all(doc)) {
    if (SKIP_TEXT.has(e.tagName.toLowerCase()) || !ok(e)) continue;
    if (![...e.children].some((c) => !SKIP_TEXT.has(c.tagName.toLowerCase()) && ok(c))) out.push(e);
  }
  return out;
}

/** The elements Playwright would find for this locator. */
function elementsMatching(doc: Document, l: Locator, testIdAttr = DEFAULT_TEST_ID_ATTR): Element[] {
  const exact = l.exact === true;
  const pick = (sel: string, test: (e: Element) => boolean) =>
    [...doc.querySelectorAll(sel)].filter(test);
  switch (l.kind) {
    case 'testId':
      return [...doc.querySelectorAll(`[${testIdAttr}=${cssString(l.value)}]`)];
    case 'css':
      try {
        return [...doc.querySelectorAll(l.value)];
      } catch {
        return [];
      }
    case 'role':
      return pick(
        '*',
        (e) => roleOf(e) === l.value && (!l.name || matches(accessibleName(e), l.name, exact)),
      );
    case 'label':
      return pick('input,select,textarea,[aria-label]', (e) =>
        labelsOf(e).some((x) => matches(x, l.value, exact)),
      );
    case 'placeholder':
      return pick('input,textarea', (e) =>
        matches(clean(e.getAttribute('placeholder')), l.value, exact),
      );
    case 'altText':
      return pick('img,area,input[type=image]', (e) =>
        matches(clean(e.getAttribute('alt')), l.value, exact),
      );
    case 'title':
      return pick('[title]', (e) => matches(clean(e.getAttribute('title')), l.value, exact));
    case 'text':
      return textMatches(doc, l.value, exact);
  }
}

/** Text that belongs to the element itself, not to its children. */
function ownText(el: Element): string {
  let s = '';
  for (const n of el.childNodes) if (n.nodeType === 3) s += n.textContent ?? '';
  return clean(s);
}

/** An id that looks generated (React ":r1:", long digits, uuids) will not survive a rebuild. */
const looksGenerated = (id: string) =>
  /^\d|\d{4,}|^:|[0-9a-f]{8}-[0-9a-f]{4}|^(ember|react|radix|headlessui|mui)-?/i.test(id);

function cssPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && cur.tagName.toLowerCase() !== 'html') {
    const id = cur.getAttribute('id');
    if (id && !looksGenerated(id) && /^[\w-]+$/.test(id)) {
      parts.unshift(`#${id}`);
      break;
    }
    const tag = cur.tagName.toLowerCase();
    const parent: Element | null = cur.parentElement;
    if (!parent) {
      parts.unshift(tag);
      break;
    }
    const same = [...parent.children].filter((c) => c.tagName === cur!.tagName);
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
    cur = parent;
  }
  return parts.join(' > ');
}

function describe(el: Element): string {
  const name = accessibleName(el);
  const tag = el.tagName.toLowerCase();
  const role =
    roleOf(el) ??
    (['p', 'span', 'div', 'td', 'strong', 'em', 'label'].includes(tag) ? 'text' : tag);
  const shown = name.length > 40 ? `${name.slice(0, 37)}…` : name;
  return shown ? `"${shown}" ${role}` : `the ${role}`;
}

export type TargetOptions = {
  /** The attribute Playwright's getByTestId reads in this project. Default data-testid. */
  testIdAttribute?: string;
};

/**
 * Builds the ranked locators for an element: test id, role and name, label, placeholder, alt text,
 * title, text, then CSS. A locator is kept only if Playwright would find exactly this one element
 * with it. If the loose match finds several, `exact: true` is tried before the locator is dropped.
 */
export function buildTarget(el: Element, opts: TargetOptions = {}): Target {
  const doc = el.ownerDocument;
  const testIdAttr = opts.testIdAttribute ?? DEFAULT_TEST_ID_ATTR;
  const found: Locator[] = [];
  const keep = (l: Locator) => {
    const hit = (x: Locator) => {
      const m = elementsMatching(doc, x, testIdAttr);
      return m.length === 1 && m[0] === el;
    };
    if (hit(l)) found.push(l);
    else if (l.kind !== 'testId' && l.kind !== 'css' && hit({ ...l, exact: true }))
      found.push({ ...l, exact: true });
  };

  const testId = el.getAttribute(testIdAttr);
  if (testId) keep({ kind: 'testId', value: testId });

  const role = roleOf(el);
  const name = accessibleName(el);
  if (role && name) keep({ kind: 'role', value: role, name });

  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const label = labelText(el) || clean(el.getAttribute('aria-label'));
    if (label) keep({ kind: 'label', value: label });
  }
  const placeholder = clean(el.getAttribute('placeholder'));
  if (placeholder && (tag === 'input' || tag === 'textarea'))
    keep({ kind: 'placeholder', value: placeholder });
  const alt = clean(el.getAttribute('alt'));
  if (
    alt &&
    (tag === 'img' || tag === 'area' || (tag === 'input' && el.getAttribute('type') === 'image'))
  )
    keep({ kind: 'altText', value: alt });
  const title = clean(el.getAttribute('title'));
  if (title) keep({ kind: 'title', value: title });
  const text = ownText(el);
  if (text && text.length <= 60) keep({ kind: 'text', value: text });

  // Other test attributes (data-cy, data-qa…) are not this project's test id, so they become CSS.
  for (const attr of TEST_ID_ATTRS.filter((a) => a !== testIdAttr)) {
    const v = el.getAttribute(attr);
    if (v) keep({ kind: 'css', value: `[${attr}=${cssString(v)}]` });
  }
  const id = el.getAttribute('id');
  if (id && !looksGenerated(id) && /^[\w-]+$/.test(id)) keep({ kind: 'css', value: `#${id}` });
  const path = cssPath(el);
  if (!found.some((l) => l.kind === 'css')) found.push({ kind: 'css', value: path });
  return { description: describe(el), locators: found.slice(0, 10) };
}
