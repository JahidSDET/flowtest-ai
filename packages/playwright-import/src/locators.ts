import type { Locator, Target } from '@flowtest/test-format';
import { fail } from './values.js';

/**
 * An element as Playwright would find it. A plain getByRole, getByLabel and so on keeps its
 * FlowTest form (`simple`); anything chained, filtered or numbered is kept as the exact Playwright
 * selector, which the "css" locator kind passes on unchanged.
 */
export interface Found {
  sel: string;
  desc: string;
  simple?: Locator;
}
export type Text = string | { source: string; flags: string };

const VARIABLE = /^\{\{\s*[A-Za-z_][\w.]*\s*\}\}/;

/**
 * The plain text a regular expression looks for, when it is only text: /sign in/i is "sign in",
 * /^Save$/ is "Save" from start to end. Undefined when the pattern really is a pattern.
 */
export function plainRegex(
  source: string,
): { text: string; start: boolean; end: boolean } | undefined {
  let s = source;
  const start = s.startsWith('^');
  if (start) s = s.slice(1);
  const end = /(^|[^\\])(\\\\)*\$$/.test(s);
  if (end) s = s.slice(0, -1);
  const openStart = s.startsWith('.*');
  if (openStart) s = s.slice(2);
  const openEnd = s.endsWith('.*') && !s.endsWith('\\.*');
  if (openEnd) s = s.slice(0, -2);
  let text = '';
  for (let i = 0; i < s.length; i++) {
    const variable = VARIABLE.exec(s.slice(i, i + 80))?.[0];
    if (variable) {
      text += variable;
      i += variable.length - 1;
      continue;
    }
    const c = s[i]!;
    if (c === '\\') {
      const next = s[++i];
      if (next === undefined || /[A-Za-z0-9]/.test(next)) return undefined;
      text += next;
    } else if (c === '.') {
      // An unescaped dot in "example.com" is meant as a dot; ".+" and the like are patterns.
      if (/[*+?{]/.test(s[i + 1] ?? '')) return undefined;
      text += c;
    } else if (/[*+?[\](){}|^$]/.test(c)) return undefined;
    else text += c;
  }
  if (!text) return undefined;
  return { text, start: start && !openStart, end: end && !openEnd };
}

const regexSel = (r: { source: string; flags: string }) =>
  `/${r.source.replace(/(^|[^\\])\//g, '$1\\/')}/${r.flags.replace(/[^imsu]/g, '')}`
    .replace(/(^|[^\\])(\\\\)*(["'`])/g, '$1$2\\$3')
    .replace(/>>/g, '\\>\\>');
const textSel = (x: Text, exact: boolean) =>
  typeof x === 'string' ? `${JSON.stringify(x)}${exact ? 's' : 'i'}` : regexSel(x);
const attrSel = (x: Text, exact: boolean) =>
  typeof x === 'string'
    ? `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"${exact ? 's' : 'i'}`
    : regexSel(x);
export const say = (x: Text) => (typeof x === 'string' ? `"${x}"` : `/${x.source}/${x.flags}`);

/** Text for a plain locator, or undefined when only the exact selector can say it. */
function plain(x: Text, exact: boolean): { value: string; exact: boolean } | undefined {
  if (typeof x === 'string') return x ? { value: x, exact } : undefined;
  const p = plainRegex(x.source);
  if (!p) return undefined;
  if (!p.start && !p.end) return { value: p.text, exact: false };
  return p.start && p.end && !x.flags.includes('i') ? { value: p.text, exact: true } : undefined;
}

const simple = (kind: Locator['kind'], x: Text, exact: boolean): Locator | undefined => {
  const p = plain(x, exact);
  return p && { kind, value: p.value, ...(p.exact ? { exact: true } : {}) };
};

export type TextKind = 'label' | 'placeholder' | 'altText' | 'title' | 'text';
const ATTR = { placeholder: 'placeholder', altText: 'alt', title: 'title' } as const;
const KIND_WORDS: Record<TextKind, (s: string) => string> = {
  label: (s) => `the ${s} field`,
  placeholder: (s) => `the field with placeholder ${s}`,
  altText: (s) => `the image ${s}`,
  title: (s) => `the element titled ${s}`,
  text: (s) => s,
};

export function byText(kind: TextKind, x: Text, exact: boolean): Found {
  const sel =
    kind === 'label'
      ? `internal:label=${textSel(x, exact)}`
      : kind === 'text'
        ? `internal:text=${textSel(x, exact)}`
        : `internal:attr=[${ATTR[kind]}=${attrSel(x, exact)}]`;
  const s = simple(kind, x, exact);
  return { sel, desc: KIND_WORDS[kind](say(x)), ...(s ? { simple: s } : {}) };
}

export function byRole(
  role: string,
  name: Text | undefined,
  exact: boolean,
  states: [string, string][],
): Found {
  const attrs = [
    ...states.map(([k, v]) => `[${k}=${v}]`),
    ...(name === undefined ? [] : [`[name=${attrSel(name, exact)}]`]),
  ].join('');
  const p = name === undefined ? undefined : plain(name, exact);
  const s: Locator | undefined =
    states.length || (name !== undefined && !p)
      ? undefined
      : {
          kind: 'role',
          value: role,
          ...(p ? { name: p.value, ...(p.exact ? { exact: true } : {}) } : {}),
        };
  return {
    sel: `internal:role=${role}${attrs}`,
    desc: name === undefined ? `the ${role}` : `the ${say(name)} ${role}`,
    ...(s ? { simple: s } : {}),
  };
}

/** `own` is false when the files use another test id attribute than the project does. */
export function byTestId(x: Text, attribute: string, own: boolean): Found {
  if (typeof x !== 'string')
    return { sel: `internal:testid=[${attribute}=${regexSel(x)}]`, desc: `the element ${say(x)}` };
  const sel = `[${attribute}="${x.replace(/["\\]/g, '\\$&')}"]`;
  return {
    sel,
    desc: `the element "${x}"`,
    simple: own ? { kind: 'testId', value: x } : { kind: 'css', value: sel },
  };
}

export const bySelector = (selector: string): Found => ({
  sel: selector,
  desc: `the element ${selector}`,
  simple: { kind: 'css', value: selector },
});

/** The page title, when it says (or holds) a text. Playwright reads no text from a title element, XPath does. */
export function titleLike(text: string, whole: boolean, anyCase: boolean): Found {
  const quote = text.includes('"') ? "'" : '"';
  if (text.includes(quote)) fail('A title with both kinds of quotes cannot be checked.');
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const said = 'normalize-space(.)';
  const own = anyCase ? `translate(${said},"${A}","${A.toLowerCase()}")` : said;
  const want = `${quote}${(anyCase ? text.toLowerCase() : text).replace(/\s+/g, ' ').trim()}${quote}`;
  return {
    sel: `xpath=/html/head/title[${whole ? `${own}=${want}` : `contains(${own},${want})`}]`,
    desc: 'the page title',
  };
}

export const inside = (base: { sel: string; desc: string }, child: Found): Found => ({
  sel: `${base.sel} >> ${child.sel}`,
  desc: `${child.desc} in ${base.desc}`,
});
const ordinal = (n: number) => {
  const last = n % 100 > 10 && n % 100 < 14 ? 0 : n % 10;
  return `${String(n)}${['th', 'st', 'nd', 'rd'][last] ?? 'th'}`;
};
export const nth = (base: Found, n: number): Found => ({
  sel: `${base.sel} >> nth=${String(n)}`,
  desc: `the ${n === 0 ? 'first' : n === -1 ? 'last' : n > 0 ? ordinal(n + 1) : `${ordinal(-n)} from last`} ${base.desc.replace(/^the /, '')}`,
});
export const withText = (base: Found, x: Text, not = false): Found => ({
  sel: `${base.sel} >> internal:has-${not ? 'not-' : ''}text=${textSel(x, false)}`,
  desc: `${base.desc} ${not ? 'without' : 'with'} ${say(x)}`,
});
export const having = (base: Found, other: Found, not = false): Found => ({
  sel: `${base.sel} >> internal:has${not ? '-not' : ''}=${JSON.stringify(other.sel)}`,
  desc: `${base.desc} ${not ? 'without' : 'that holds'} ${other.desc}`,
});
export const and = (base: Found, sel: string, desc = base.desc): Found => ({
  sel: `${base.sel} >> internal:and=${JSON.stringify(sel)}`,
  desc,
});
export const or = (base: Found, other: Found): Found => ({
  sel: `${base.sel} >> internal:or=${JSON.stringify(other.sel)}`,
  desc: `${base.desc} or ${other.desc}`,
});
export const visibleOnly = (base: Found): Found => ({
  sel: `${base.sel} >> visible=true`,
  desc: base.desc,
});
export const enterFrame = (base: { sel: string; desc: string }) => ({
  sel: `${base.sel} >> internal:control=enter-frame`,
  desc: `the frame ${base.desc.replace(/^the element /, '')}`,
});

const short = (s: string) => (s.length > 200 ? `${s.slice(0, 197)}...` : s);

export function toTarget(f: Found): Target {
  const l = f.simple ?? { kind: 'css' as const, value: f.sel };
  if (l.value.length > 500 || (l.name?.length ?? 0) > 200)
    fail('The way this element is found is too long. Pick the element in the test editor.');
  return f.simple ? { locators: [l] } : { description: short(f.desc), locators: [l] };
}
