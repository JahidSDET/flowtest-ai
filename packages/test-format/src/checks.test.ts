import { describe, expect, it } from 'vitest';
import { hasNoChecks } from './checks.js';

describe('hasNoChecks', () => {
  it('warns for a test that only does things', () => {
    expect(hasNoChecks([{ type: 'navigate' }, { type: 'click' }, { type: 'fill' }])).toBe(true);
  });
  it('is quiet when any step checks something', () => {
    expect(hasNoChecks([{ type: 'click' }, { type: 'assertText' }])).toBe(false);
    expect(hasNoChecks([{ type: 'apiRequest' }, { type: 'apiAssert' }])).toBe(false);
  });
  it('is quiet for an empty test and for steps that run other steps', () => {
    expect(hasNoChecks([])).toBe(false);
    expect(hasNoChecks([{ type: 'click' }, { type: 'useStepGroup' }])).toBe(false);
    expect(hasNoChecks([{ type: 'callApiTest' }])).toBe(false);
  });
});
