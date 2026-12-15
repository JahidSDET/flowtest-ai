import { CURRENT_SCHEMA_VERSION, StepSchema, type Step, type TestDefinition } from './schema.js';

/** One thing the recorder captured. Sequence numbers are assigned by the extension and never reused. */
export type RecordedEvent = { seq: number; op: 'add'; step: unknown } | { seq: number; op: 'undo' };

const sameTarget = (a: Step, b: Step) => {
  if (!('target' in a) || !('target' in b) || !a.target || !b.target) return false;
  const x = a.target.locators[0];
  const y = b.target.locators[0];
  return Boolean(x && y && x.kind === y.kind && x.value === y.value && x.name === y.name);
};

/**
 * Turns a recording into a draft test: replays adds and undos in order, then tidies the result.
 * - Typing into the same field twice in a row keeps only the last value.
 * - A page address repeated right after itself is dropped.
 * Steps that do not match the test format are skipped, so one bad capture cannot lose the recording.
 */
export function buildDraft(events: readonly RecordedEvent[]): {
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
    const step = parsed.data;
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
