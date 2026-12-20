import {
  RANDOM_TOKEN,
  parseRandomToken,
  type GenerateKind,
  type RandomOptions,
} from '@flowtest/test-format';

/** A quoted TypeScript string literal: single quotes, or double quotes when the text has an apostrophe. */
export function lit(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  const body = s
    .replace(/\\/g, '\\\\')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replaceAll(q, `\\${q}`);
  return `${q}${body}${q}`;
}

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
/** A {{name}} or a random token, in one pass over the text. */
const PART = new RegExp(`${RANDOM_TOKEN.source}|${VAR.source}`, 'g');

/** The exported call that makes a value, for example random.number({ min: 1, max: 100 }). */
export function randomCall(kind: GenerateKind, o: RandomOptions): string {
  const fields = Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? lit(v) : String(v)}`);
  return `random.${kind}(${fields.length ? `{ ${fields.join(', ')} }` : ''})`;
}

/** Code for one {{...}} part: a saved value, or a call that makes a random one. */
function partCode(token: string | undefined, name: string | undefined): string {
  if (name !== undefined) return `vars.${name}`;
  const parsed = parseRandomToken(token!);
  // A badly written token is left as plain text; the app refuses it before export anyway.
  return parsed?.ok ? randomCall(parsed.kind, parsed.options) : lit(`{{${token!}}}`);
}

/**
 * A TypeScript expression for a step value. Text without {{variables}} becomes a plain string;
 * text with variables becomes a template literal that reads them from `vars`.
 */
export function expr(s: string, names = true): string {
  const parts = [...s.matchAll(PART)]
    .filter((m) => names || m[1] !== undefined)
    .map((m) => ({
      at: m.index,
      length: m[0].length,
      // Group 1 is a random token, group 2 a saved name. {{timestamp}} is both: a saved value wins.
      code: m[1] === 'timestamp' ? '(vars.timestamp ?? String(Date.now()))' : partCode(m[1], m[2]),
    }));
  if (parts.length === 0) return lit(s);
  if (parts.length === 1 && parts[0]!.length === s.length) return parts[0]!.code;
  let out = '';
  let last = 0;
  for (const p of parts) {
    out += escapeTemplate(s.slice(last, p.at));
    out += `\${${p.code}}`;
    last = p.at + p.length;
  }
  out += escapeTemplate(s.slice(last));
  return `\`${out}\``;
}

function escapeTemplate(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

/** One line of text that is safe inside a // comment. */
export function comment(s: string): string {
  return s.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
}

export function slugify(s: string, fallback: string): string {
  const slug = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || fallback;
}

/** A valid camelCase identifier, never a reserved word. */
export function identifier(s: string, prefix: string): string {
  const parts = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const body = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  return `${prefix}${body || 'Steps'}`;
}

/** Makes `base` unique among `taken` by adding -2, -3… and records the result. */
export function unique(base: string, taken: Set<string>, sep = '-'): string {
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) candidate = `${base}${sep}${n}`;
  taken.add(candidate);
  return candidate;
}
