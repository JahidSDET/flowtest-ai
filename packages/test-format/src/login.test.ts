import { describe, expect, it } from 'vitest';
import { loginStepCount, dropLoginSteps } from './login.js';
import type { Step } from './schema.js';

const group = (id: string): Step => ({ id, type: 'useStepGroup', stepGroupId: 'g1' }) as Step;
const goto = (id: string, url: string): Step => ({ id, type: 'goto', url }) as Step;

describe('loginStepCount', () => {
  it('counts every step of the sign-in test when the test begins with them', () => {
    const signIn = [goto('a', '/login'), goto('b', '/home')];
    expect(loginStepCount([goto('x', '/login'), goto('y', '/home'), goto('z', '/p')], signIn)).toBe(
      2,
    );
  });
  it('counts one step when both begin with the same step group', () => {
    expect(loginStepCount([group('1'), goto('x', '/p')], [group('2'), goto('y', '/h')])).toBe(1);
  });
  it('is 0 for different sign-in steps or no sign-in steps', () => {
    expect(loginStepCount([goto('x', '/other')], [goto('a', '/login')])).toBe(0);
    expect(loginStepCount([goto('x', '/p')], [])).toBe(0);
  });
  it('drops the same steps it counts', () => {
    expect(dropLoginSteps([group('1'), goto('x', '/p')], [group('2')])).toHaveLength(1);
  });
});
