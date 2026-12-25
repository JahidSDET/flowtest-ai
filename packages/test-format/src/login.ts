import type { Step } from './schema.js';

const plain = (s: Step) => {
  const { id: _id, note: _note, ...rest } = s as Step & { note?: string };
  void _id;
  void _note;
  return JSON.stringify(rest);
};

/**
 * How many steps at the start of a test are its sign-in, for a test that starts already signed in.
 * Two cases count: the test begins with all the steps of the sign-in test (the same step group, or the
 * same steps typed out), or both begin with the same step group. Anything else is 0, so a test never
 * loses a step it needs. The worker skips this many steps, and the app shows the same number.
 */
export function loginStepCount(steps: Step[], signIn: Step[]): number {
  if (signIn.length === 0) return 0;
  if (signIn.length <= steps.length && signIn.every((s, i) => plain(s) === plain(steps[i]!)))
    return signIn.length;
  const first = signIn[0]!;
  if (first.type === 'useStepGroup' && steps[0] && plain(steps[0]) === plain(first)) return 1;
  return 0;
}

/** The steps left after the sign-in at the start is taken off. */
export const dropLoginSteps = (steps: Step[], signIn: Step[]): Step[] =>
  steps.slice(loginStepCount(steps, signIn));
