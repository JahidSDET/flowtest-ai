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

/**
 * A TypeScript expression for a step value. Text without {{variables}} becomes a plain string;
 * text with variables becomes a template literal that reads them from `vars`.
 */
export function expr(s: string): string {
  const only = /^\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/.exec(s);
  if (only) return `vars.${only[1]!}`;
  if (!VAR.test(s)) {
    VAR.lastIndex = 0;
    return lit(s);
  }
  VAR.lastIndex = 0;
  let out = '';
  let last = 0;
  for (const m of s.matchAll(VAR)) {
    out += escapeTemplate(s.slice(last, m.index));
    out += `\${vars.${m[1]!}}`;
    last = m.index + m[0].length;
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
