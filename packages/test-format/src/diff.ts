import { describeStep } from './describe.js';
import type { Step, TestDefinition, TestHeader } from './schema.js';

export type DiffLine =
  | { kind: 'same'; text: string }
  | { kind: 'added'; text: string }
  | { kind: 'removed'; text: string }
  | { kind: 'changed'; before: string; after: string };

/**
 * Compares two versions step by step, matching steps by id. Steps that moved count as removed
 * and added, which keeps the result easy to read for non-coders.
 */
export function diffDefinitions(a: TestDefinition, b: TestDefinition): DiffLine[] {
  const key = (s: Step) => canonicalJson(s);
  const n = a.steps.length;
  const m = b.steps.length;
  // Longest common subsequence on step ids keeps order changes readable.
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i]![j] =
        a.steps[i]!.id === b.steps[j]!.id
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    const sa = a.steps[i];
    const sb = b.steps[j];
    if (sa && sb && sa.id === sb.id) {
      out.push(
        key(sa) === key(sb)
          ? { kind: 'same', text: describeStep(sa) }
          : { kind: 'changed', before: describeStep(sa), after: describeStep(sb) },
      );
      i++;
      j++;
    } else if (sa && (!sb || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      out.push({ kind: 'removed', text: describeStep(sa) });
      i++;
    } else if (sb) {
      out.push({ kind: 'added', text: describeStep(sb) });
      j++;
    }
  }
  const rule = (h: TestHeader) =>
    `Request header ${h.name}: ${h.action === 'remove' ? 'removed from requests' : h.value}${h.enabled ? '' : ' (off)'}`;
  const before = (a.headers ?? []).map(rule);
  const after = (b.headers ?? []).map(rule);
  for (const text of before) if (!after.includes(text)) out.push({ kind: 'removed', text });
  for (const text of after) if (!before.includes(text)) out.push({ kind: 'added', text });
  return out;
}

/** Stable text for comparing definitions (keys sorted), so formatting never counts as a change. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y)),
        )
      : v,
  );
}
