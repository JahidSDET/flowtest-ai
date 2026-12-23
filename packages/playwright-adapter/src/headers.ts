import { expandRandom } from './random.js';

/** One request header to add, change or remove while a test runs (ModHeader style). */
export interface HeaderRule {
  name: string;
  action: 'set' | 'remove';
  /** May use {{variables}}; filled in for every request. Ignored for "remove". */
  value: string;
  /** "site": only requests to the environment's own host. "all": every address. */
  appliesTo: 'site' | 'all';
}

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const fill = (s: string, vars: Record<string, string>) =>
  expandRandom(
    s.replace(VAR, (whole, name: string) => vars[name] ?? whole),
    vars,
  );

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};

/** The rules that apply to one address, with variables filled in. Later rules win over earlier ones. */
export function rulesFor(
  url: string,
  baseUrl: string,
  rules: readonly HeaderRule[] | undefined,
  vars: Record<string, string>,
): { set: Record<string, string>; remove: string[] } | null {
  if (!rules || rules.length === 0) return null;
  const target = hostOf(url);
  const site = baseUrl ? hostOf(baseUrl) : null;
  const set = new Map<string, string>();
  const remove = new Set<string>();
  for (const r of rules) {
    if (r.appliesTo === 'site' && (target === null || target !== site)) continue;
    const key = r.name.toLowerCase();
    if (r.action === 'remove') {
      set.delete(key);
      remove.add(key);
    } else {
      remove.delete(key);
      set.set(key, fill(r.value, vars));
    }
  }
  if (set.size === 0 && remove.size === 0) return null;
  return { set: Object.fromEntries(set), remove: [...remove] };
}

/** Applies the rules to a request's own headers (lower-case names) and returns the changed copy, or null when nothing applies. */
export function patchHeaders(
  current: Record<string, string>,
  rules: { set: Record<string, string>; remove: string[] },
): Record<string, string> {
  const out = { ...current };
  for (const k of rules.remove) delete out[k];
  Object.assign(out, rules.set);
  return out;
}

/** Merges environment rules with a test's own: a test rule replaces the environment rule of the same name. */
export function mergeHeaderRules(
  environment: readonly HeaderRule[],
  test: readonly HeaderRule[],
): HeaderRule[] {
  const overridden = new Set(test.map((r) => r.name.toLowerCase()));
  return [...environment.filter((r) => !overridden.has(r.name.toLowerCase())), ...test];
}
