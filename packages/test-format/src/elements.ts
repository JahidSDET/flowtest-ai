import type { Step, Target } from './schema.js';

/** What the library knows about one element when a test is run or exported. */
export interface LibraryElement {
  id: string;
  name: string;
  pageName: string;
  archived: boolean;
  version: number;
  target: Target;
}
export type ElementLibrary = ReadonlyMap<string, LibraryElement>;

/** Ids of the page elements steps point at, in order, without repeats. */
export function elementsUsed(steps: Step[]): string[] {
  const ids: string[] = [];
  for (const s of steps) {
    const id = 'target' in s ? s.target?.elementId : undefined;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Plain-language reason a step's element cannot be used, or undefined when it can. */
export function elementProblem(elementId: string, library: ElementLibrary): string | undefined {
  const el = library.get(elementId);
  if (!el)
    return 'This step uses a page element that no longer exists. Pick another element or fill in the locators again.';
  if (el.archived)
    return `The element '${el.name}' on '${el.pageName}' was archived. Restore it or pick another.`;
  return undefined;
}

export interface ResolvedSteps {
  steps: Step[];
  /** Step id -> what is wrong. Steps with a problem keep their saved copy of the locators. */
  problems: Map<string, string>;
  /** Step id -> element version used, for the run report. */
  versions: Map<string, number>;
}

/**
 * Swaps each referencing step's locators for the element's current ones, so fixing an element once
 * fixes every test that uses it. Steps without an element are returned untouched. A missing or
 * archived element is reported in `problems` (the caller decides whether that stops the run) and
 * the saved copy of the locators is used meanwhile. Pure: no database, no Playwright.
 */
export function resolveElements(steps: Step[], library: ElementLibrary): ResolvedSteps {
  const problems = new Map<string, string>();
  const versions = new Map<string, number>();
  const out = steps.map((s) => {
    const t = 'target' in s ? s.target : undefined;
    if (!t?.elementId) return s;
    const problem = elementProblem(t.elementId, library);
    if (problem) {
      problems.set(s.id, problem);
      return s;
    }
    const el = library.get(t.elementId)!;
    versions.set(s.id, el.version);
    return {
      ...s,
      target: { ...t, locators: el.target.locators },
    } as Step;
  });
  return { steps: out, problems, versions };
}

/** Removes the element links, leaving plain inline locators (for flat export and old readers). */
export function inlineElements(steps: Step[], library?: ElementLibrary): Step[] {
  const { steps: resolved } = library ? resolveElements(steps, library) : { steps };
  return resolved.map((s) => {
    if (!('target' in s) || !s.target?.elementId) return s;
    const { elementId: _drop, ...target } = s.target;
    void _drop;
    return { ...s, target } as Step;
  });
}
