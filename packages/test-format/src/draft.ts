import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_TEST_ID_ATTRIBUTE,
  StepSchema,
  type Locator,
  type Step,
  type TestDefinition,
} from './schema.js';

/** One thing the recorder captured. Sequence numbers are assigned by the extension and never reused. */
export type RecordedEvent = { seq: number; op: 'add'; step: unknown } | { seq: number; op: 'undo' };

const sameTarget = (a: Step, b: Step) => {
  if (!('target' in a) || !('target' in b) || !a.target || !b.target) return false;
  const x = a.target.locators[0];
  const y = b.target.locators[0];
  return Boolean(x && y && x.kind === y.kind && x.value === y.value && x.name === y.name);
};

const cssAttr = (attr: string, v: string) => `[${attr}="${v.replace(/["\\]/g, '\\$&')}"]`;

/**
 * The recorder reads data-testid. When a project uses another attribute for test ids, a recorded
 * data-testid becomes a CSS locator (Playwright would not read it) and a recorded `[attr="x"]`
 * CSS locator for the project's attribute becomes the test id locator.
 */
export function adaptTestIds(step: Step, attr: string): Step {
  if (attr === DEFAULT_TEST_ID_ATTRIBUTE || !('target' in step) || !step.target) return step;
  const own = new RegExp(`^\\[${attr}="(.*)"\\]$`);
  const locators: Locator[] = [];
  const promoted: Locator[] = [];
  for (const l of step.target.locators) {
    if (l.kind === 'testId') {
      locators.push({ kind: 'css', value: cssAttr(DEFAULT_TEST_ID_ATTRIBUTE, l.value) });
      continue;
    }
    const m = l.kind === 'css' ? own.exec(l.value) : null;
    if (m) promoted.push({ kind: 'testId', value: (m[1] ?? '').replace(/\\(["\\])/g, '$1') });
    else locators.push(l);
  }
  return { ...step, target: { ...step.target, locators: [...promoted, ...locators] } } as Step;
}

/**
 * Turns a recording into a draft test: replays adds and undos in order, then tidies the result.
 * - Typing into the same field twice in a row keeps only the last value.
 * - A page address repeated right after itself is dropped.
 * Steps that do not match the test format are skipped, so one bad capture cannot lose the recording.
 */
export function buildDraft(
  events: readonly RecordedEvent[],
  testIdAttribute: string = DEFAULT_TEST_ID_ATTRIBUTE,
): {
  definition: TestDefinition;
  skipped: number;
} {
  const steps: Step[] = [];
  let skipped = 0;
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.op === 'undo') {
      steps.pop();
      continue;
    }
    const parsed = StepSchema.safeParse(e.step);
    if (!parsed.success) {
      skipped += 1;
      continue;
    }
    const step = adaptTestIds(parsed.data, testIdAttribute);
    const prev = steps[steps.length - 1];
    if (prev && prev.type === 'fill' && step.type === 'fill' && sameTarget(prev, step)) {
      steps[steps.length - 1] = { ...step, id: prev.id };
      continue;
    }
    if (prev && prev.type === 'navigate' && step.type === 'navigate' && prev.url === step.url) {
      continue;
    }
    if (steps.some((s) => s.id === step.id)) {
      skipped += 1;
      continue;
    }
    steps.push(step);
  }
  return { definition: { schemaVersion: CURRENT_SCHEMA_VERSION, steps }, skipped };
}
