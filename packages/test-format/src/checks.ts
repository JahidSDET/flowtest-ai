import type { Step } from './schema.js';

/** Steps that prove something about the page or an API answer. Everything else only does things. */
const CHECKS = new Set([
  'assertVisible',
  'assertText',
  'assertUrl',
  'assertTitle',
  'assertValue',
  'assertHidden',
  'assertCount',
  'assertDisabled',
  'apiAssert',
  'downloadFile',
]);
/** A custom item counts as a check only when its kind says so. */
/** Steps that run other steps. They may hold checks we cannot see here, so they never trigger the warning. */
const NESTED = new Set(['useStepGroup', 'callApiTest']);

/**
 * True for a test that clicks and types but never checks anything: it passes even when the app is broken.
 * An empty test is not "without checks"; it is just empty.
 */
export function hasNoChecks(steps: readonly Pick<Step, 'type'>[]): boolean {
  if (steps.length === 0) return false;
  return !steps.some(
    (s) =>
      CHECKS.has(s.type) ||
      NESTED.has(s.type) ||
      (s.type === 'custom' && (s as { kind?: string }).kind === 'check'),
  );
}
