import { canonicalJson } from './diff.js';
import type { Locator, Step, Target } from './schema.js';

/**
 * "Organize my tests": moves the inline locators of existing tests onto page elements. Pure, so the API, tests and
 * any later tool share the same answer. Three parts:
 *
 * 1. `planOrganize` (dry run): groups every inline target by page and primary locator, reuses existing elements, and
 *    lists near-duplicates for a person to decide. Writes nothing.
 * 2. `linkSteps`: applies a plan to one test's steps (adds `elementId`, keeps the saved locator copy).
 * 3. `mergeSteps`: a three-way merge by step id, so a test edited between the dry run and apply (or between apply and
 *    undo) keeps the person's newer edits: only steps still identical to the base are changed.
 */

export interface OrganizeTest {
  testId: string;
  name: string;
  version: number;
  steps: Step[];
}
export interface ExistingPage {
  id: string;
  name: string;
  urlPatterns: string[];
}
export interface ExistingElement {
  id: string;
  pageId: string;
  name: string;
  locators: Locator[];
}

export interface PlannedPage {
  key: string;
  existingId: string | null;
  name: string;
  urlPattern: string | null;
}
export interface PlannedElement {
  key: string;
  pageKey: string;
  existingId: string | null;
  name: string;
  locators: Locator[];
  /** How many steps would point at it. */
  uses: number;
  tests: number;
}
export interface NearDuplicate {
  pageKey: string;
  /** Element keys that look like the same thing found in different ways. */
  keys: string[];
  /** The shared accessible name or label that made them look alike. */
  label: string;
}
export interface PlannedTest {
  testId: string;
  name: string;
  version: number;
  /** Steps that would be linked to an element. */
  links: number;
}
export interface OrganizePlan {
  pages: PlannedPage[];
  elements: PlannedElement[];
  nearDuplicates: NearDuplicate[];
  tests: PlannedTest[];
  /** Step id -> element key, per test. */
  assignments: Record<string, Record<string, string>>;
  summary: {
    targets: number;
    newElements: number;
    reusedElements: number;
    newPages: number;
    reusedPages: number;
    alreadyLinked: number;
  };
}

export const UNSORTED_KEY = 'unsorted';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The page a URL belongs to: its path with ids replaced, no origin, query or hash. `{{baseUrl}}/users/42?x` and
 * `https://shop.test/users/7` both become `/users/:id`. Variables elsewhere become `:var`.
 */
export function pagePattern(url: string): string {
  let path = url.trim().replace(/^\{\{\s*\w+\s*\}\}/, '');
  const abs = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(path);
  if (abs) path = path.slice(abs[0].length);
  path = path.split(/[?#]/)[0] ?? '';
  const parts = path
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (/^\{\{.*\}\}$/.test(seg)) return ':var';
      if (/^\d+$/.test(seg) || UUID.test(seg) || /^[0-9a-f]{16,}$/i.test(seg)) return ':id';
      return seg.toLowerCase();
    });
  return `/${parts.join('/')}`;
}

/** "Users page" from "/users/:id"; "Home page" from "/". */
export function pageNameFor(pattern: string | null): string {
  if (pattern === null) return 'Unsorted';
  const words = pattern
    .split('/')
    .filter((s) => s && !s.startsWith(':'))
    .map((s) => s.replace(/[-_.]+/g, ' '));
  if (words.length === 0) return 'Home page';
  const text = words.join(' ').trim();
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} page`;
}

const locatorKey = (l: Locator) =>
  canonicalJson({ kind: l.kind, value: l.value, name: l.name ?? null, exact: l.exact ?? false });

/** The words a person sees for an element, used to spot near-duplicates. */
function labelOf(target: Target): string | null {
  for (const l of target.locators) {
    const text =
      l.kind === 'role' ? l.name : l.kind === 'css' || l.kind === 'testId' ? null : l.value;
    if (text && text.trim()) return text.trim().toLowerCase();
  }
  return null;
}

function humanize(s: string): string {
  const t = s
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}` : t;
}

/** A readable element name from its target: "Sign in button", "Email", "Search box". */
export function elementNameFor(target: Target): string {
  if (target.description?.trim()) return target.description.trim().slice(0, 80);
  const l = target.locators[0]!;
  switch (l.kind) {
    case 'role':
      return humanize(`${l.name ?? ''} ${l.value === 'textbox' ? 'box' : l.value}`).slice(0, 80);
    case 'testId':
      return humanize(l.value).slice(0, 80);
    case 'css':
      return 'Element';
    default:
      return humanize(l.value).slice(0, 80);
  }
}

function uniqueName(wanted: string, taken: Set<string>): string {
  const base = wanted || 'Element';
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

const targetOf = (s: Step): Target | undefined => ('target' in s ? s.target : undefined);

/** Dry run. Deterministic: the same tests and library give the same plan, keys and names. */
export function planOrganize(
  tests: OrganizeTest[],
  pages: ExistingPage[],
  elements: ExistingElement[],
): OrganizePlan {
  const plannedPages = new Map<string, PlannedPage>();
  const planned = new Map<string, PlannedElement>();
  const testsUsing = new Map<string, Set<string>>();
  const assignments: Record<string, Record<string, string>> = {};
  const pageNames = new Set(pages.map((p) => p.name.toLowerCase()));
  const namesOnPage = new Map<string, Set<string>>();
  let targets = 0;
  let alreadyLinked = 0;

  const pageFor = (pattern: string | null): PlannedPage => {
    const existing =
      pattern === null ? undefined : pages.find((p) => p.urlPatterns.includes(pattern));
    const key = existing
      ? `page:${existing.id}`
      : pattern === null
        ? UNSORTED_KEY
        : `new:${pattern}`;
    let p = plannedPages.get(key);
    if (!p) {
      p = existing
        ? { key, existingId: existing.id, name: existing.name, urlPattern: pattern }
        : {
            key,
            existingId: null,
            name: uniqueName(pageNameFor(pattern), pageNames),
            urlPattern: pattern,
          };
      plannedPages.set(key, p);
      namesOnPage.set(
        key,
        new Set(
          elements
            .filter((e) => existing && e.pageId === existing.id)
            .map((e) => e.name.toLowerCase()),
        ),
      );
    }
    return p;
  };

  const sorted = [...tests].sort(
    (a, b) => a.name.localeCompare(b.name) || a.testId.localeCompare(b.testId),
  );
  for (const test of sorted) {
    let pattern: string | null = null;
    const linkMap: Record<string, string> = {};
    for (const step of test.steps) {
      if (step.type === 'navigate') pattern = pagePattern(step.url);
      if (step.type === 'assertUrl') pattern = pagePattern(step.url);
      const target = targetOf(step);
      if (!target) continue;
      if (target.elementId) {
        alreadyLinked++;
        continue;
      }
      targets++;
      const page = pageFor(pattern);
      const primary = locatorKey(target.locators[0]!);
      const existing = page.existingId
        ? elements.find(
            (e) =>
              e.pageId === page.existingId &&
              e.locators[0] &&
              locatorKey(e.locators[0]) === primary,
          )
        : undefined;
      const key = existing ? `el:${existing.id}` : `${page.key}|${primary}`;
      let el = planned.get(key);
      if (!el) {
        el = existing
          ? {
              key,
              pageKey: page.key,
              existingId: existing.id,
              name: existing.name,
              locators: existing.locators,
              uses: 0,
              tests: 0,
            }
          : {
              key,
              pageKey: page.key,
              existingId: null,
              name: uniqueName(elementNameFor(target), namesOnPage.get(page.key)!),
              locators: target.locators,
              uses: 0,
              tests: 0,
            };
        planned.set(key, el);
      } else if (!el.existingId) {
        // Same primary locator found with other fallbacks: keep them all, so no locator is lost.
        const have = new Set(el.locators.map(locatorKey));
        for (const l of target.locators)
          if (!have.has(locatorKey(l)) && el.locators.length < 10) {
            el.locators = [...el.locators, l];
            have.add(locatorKey(l));
          }
      }
      el.uses++;
      if (!testsUsing.has(key)) testsUsing.set(key, new Set());
      testsUsing.get(key)!.add(test.testId);
      linkMap[step.id] = key;
    }
    if (Object.keys(linkMap).length) assignments[test.testId] = linkMap;
  }
  for (const [key, set] of testsUsing) planned.get(key)!.tests = set.size;

  // Near-duplicates: same page, same visible words, found in different ways. Never merged without a person.
  const nearDuplicates: NearDuplicate[] = [];
  const byLabel = new Map<string, string[]>();
  for (const el of planned.values()) {
    const label = labelOf({ locators: el.locators });
    if (!label) continue;
    const k = `${el.pageKey}\u0000${label}`;
    byLabel.set(k, [...(byLabel.get(k) ?? []), el.key]);
  }
  for (const [k, keys] of byLabel) {
    if (keys.length < 2) continue;
    const [pageKey, label] = k.split('\u0000') as [string, string];
    nearDuplicates.push({ pageKey, keys: keys.sort(), label });
  }

  const els = [...planned.values()];
  const pgs = [...plannedPages.values()];
  return {
    pages: pgs,
    elements: els,
    nearDuplicates,
    tests: sorted
      .filter((t) => assignments[t.testId])
      .map((t) => ({
        testId: t.testId,
        name: t.name,
        version: t.version,
        links: Object.keys(assignments[t.testId]!).length,
      })),
    assignments,
    summary: {
      targets,
      newElements: els.filter((e) => !e.existingId).length,
      reusedElements: els.filter((e) => e.existingId).length,
      newPages: pgs.filter((p) => !p.existingId).length,
      reusedPages: pgs.filter((p) => p.existingId).length,
      alreadyLinked,
    },
  };
}

/** Links each assigned step to its element id. The saved locator copy stays, so older readers still work. */
export function linkSteps(
  steps: Step[],
  assignment: Record<string, string>,
  elementIdOf: (key: string) => string | undefined,
): Step[] {
  return steps.map((s) => {
    const key = assignment[s.id];
    const target = targetOf(s);
    const id = key ? elementIdOf(key) : undefined;
    if (!id || !target || target.elementId) return s;
    return { ...s, target: { ...target, elementId: id } } as Step;
  });
}

export interface MergeResult {
  steps: Step[];
  /** Steps that would have changed but were edited by someone since: their newer edit was kept. */
  kept: string[];
  /** Steps actually changed. */
  changed: number;
}

/**
 * Three-way merge by step id. `base` is what the change was computed from, `ours` is base with the change applied,
 * `theirs` is the test as it is now. A step takes our version only when theirs still equals base; anything a person
 * edited, added, removed or moved since stays exactly as they left it.
 */
export function mergeSteps(base: Step[], ours: Step[], theirs: Step[]): MergeResult {
  const baseById = new Map(base.map((s) => [s.id, s]));
  const oursById = new Map(ours.map((s) => [s.id, s]));
  const kept: string[] = [];
  let changed = 0;
  const steps = theirs.map((t) => {
    const b = baseById.get(t.id);
    const o = oursById.get(t.id);
    if (!b || !o) return t;
    const ourChange = canonicalJson(o) !== canonicalJson(b);
    if (!ourChange) return t;
    if (canonicalJson(t) === canonicalJson(b)) {
      changed++;
      return o;
    }
    kept.push(t.id);
    return t;
  });
  return { steps, kept, changed };
}
