import type { Step, Target } from './schema.js';

/** The plain-language name of an element, for sentences like "Click the Sign in button". */
export function describeTarget(t: Target | undefined): string {
  if (!t) return 'the page';
  if (t.description) return t.description;
  const l = t.locators[0]!;
  switch (l.kind) {
    case 'role':
      return l.name ? `the "${l.name}" ${l.value}` : `the ${l.value}`;
    case 'label':
      return `the "${l.value}" field`;
    case 'text':
      return `"${l.value}"`;
    case 'testId':
      return `the element "${l.value}"`;
    case 'css':
      return `the element ${l.value}`;
  }
}

/** One plain-language sentence per step. Variables like {{password}} are shown as written. */
export function describeStep(
  s: Step,
  names?: { stepGroup?: (id: string) => string | undefined },
): string {
  if (s.note) return s.note;
  switch (s.type) {
    case 'navigate':
      return `Go to ${s.url}`;
    case 'click':
      return `Click ${describeTarget(s.target)}`;
    case 'fill':
      return `Type "${s.value}" into ${describeTarget(s.target)}`;
    case 'select':
      return `Choose "${s.option}" in ${describeTarget(s.target)}`;
    case 'check':
      return `${s.checked ? 'Tick' : 'Untick'} ${describeTarget(s.target)}`;
    case 'hover':
      return `Hover over ${describeTarget(s.target)}`;
    case 'pressKey':
      return s.target ? `Press ${s.key} in ${describeTarget(s.target)}` : `Press ${s.key}`;
    case 'waitFor':
      return s.target
        ? `Wait until ${describeTarget(s.target)} appears`
        : `Wait ${((s.milliseconds ?? 1000) / 1000).toString()} seconds`;
    case 'assertVisible':
      return `Check that ${describeTarget(s.target)} is visible`;
    case 'assertText':
      return `Check that ${describeTarget(s.target)} ${s.match === 'equals' ? 'says' : 'contains'} "${s.text}"`;
    case 'assertUrl':
      return `Check that the address ${s.match === 'equals' ? 'is' : 'contains'} ${s.url}`;
    case 'assertValue':
      return `Check that ${describeTarget(s.target)} has the value "${s.value}"`;
    case 'useStepGroup': {
      const name = names?.stepGroup?.(s.stepGroupId);
      return name ? `Run the step group "${name}"` : 'Run a reusable step group';
    }
    case 'setVariable':
      return `Set {{${s.name}}} to "${s.value}"`;
  }
}

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Every {{variable}} a definition refers to, so the editor can warn about missing ones. */
export function variablesUsed(steps: Step[]): string[] {
  const found = new Set<string>();
  for (const s of steps) {
    for (const v of Object.values(s)) {
      if (typeof v === 'string') for (const m of v.matchAll(VAR)) found.add(m[1]!);
    }
  }
  return [...found].sort();
}

/** Ids of the step groups a list of steps uses, in order, without repeats. */
export function stepGroupsUsed(steps: Step[]): string[] {
  const ids: string[] = [];
  for (const s of steps) {
    if (s.type === 'useStepGroup' && s.stepGroupId && !ids.includes(s.stepGroupId))
      ids.push(s.stepGroupId);
  }
  return ids;
}
