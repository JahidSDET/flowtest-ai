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

const TEST_ID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];
const cssString = (v: string) => `"${v.replace(/["\\]/g, '\\$&')}"`;

function* all(doc: Document): Generator<Element> {
  yield* doc.querySelectorAll('*');
}

export function countMatches(doc: Document, l: Locator): number {
  switch (l.kind) {
    case 'testId':
      return doc.querySelectorAll(`[data-testid=${cssString(l.value)}]`).length;
    case 'css':
      try {
        return doc.querySelectorAll(l.value).length;
      } catch {
        return 0;
      }
    case 'role': {
      let n = 0;
      for (const e of all(doc))
        if (roleOf(e) === l.value && (!l.name || accessibleName(e) === l.name)) n++;
      return n;
    }
    case 'label': {
      let n = 0;
      for (const e of doc.querySelectorAll('input,select,textarea'))
        if (labelText(e) === l.value) n++;
      return n;
    }
    case 'text': {
      let n = 0;
      for (const e of all(doc)) if (ownText(e) === l.value) n++;
      return n;
    }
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

/** Builds the ranked locators for an element: test id, role and name, label, text, then CSS. */
export function buildTarget(el: Element): Target {
  const doc = el.ownerDocument;
  const found: Locator[] = [];
  const keep = (l: Locator) => {
    if (countMatches(doc, l) === 1) found.push(l);
  };

  const testId = el.getAttribute('data-testid');
  if (testId) keep({ kind: 'testId', value: testId });

  const role = roleOf(el);
  const name = accessibleName(el);
  if (role && name) keep({ kind: 'role', value: role, name });

  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const label = labelText(el);
    if (label) keep({ kind: 'label', value: label });
  }
  const text = ownText(el);
  if (text && text.length <= 60) keep({ kind: 'text', value: text });

  // Other test attributes (data-cy, data-qa…) are not Playwright's test id, so they become CSS.
  for (const attr of TEST_ID_ATTRS.slice(1)) {
    const v = el.getAttribute(attr);
    if (v) keep({ kind: 'css', value: `[${attr}=${cssString(v)}]` });
  }
  const id = el.getAttribute('id');
  if (id && !looksGenerated(id) && /^[\w-]+$/.test(id)) keep({ kind: 'css', value: `#${id}` });
  const path = cssPath(el);
  if (!found.some((l) => l.kind === 'css')) found.push({ kind: 'css', value: path });
  return { description: describe(el), locators: found.slice(0, 10) };
}
