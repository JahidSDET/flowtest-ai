import type { Step } from '@flowtest/test-format';
import { describe, expect, it } from 'vitest';
import { explainError } from './run.js';

const step = { id: 's', type: 'assertText' } as unknown as Step;

describe('explainError', () => {
  it('names the expected and actual text', () => {
    const e = new Error(
      'expect(locator).toContainText(expected) failed\nExpected substring: "Paid"\nReceived string:    "Open"',
    );
    expect(explainError(e, step, 5000)).toContain('Expected "Paid" but the page had "Open"');
  });

  it('does not show the line counts of a long text as if they were the values', () => {
    const e = new Error(
      'expect(locator).toContainText(expected) failed\n- Expected substring  - 1\n+ Received string     + 9',
    );
    expect(explainError(e, step, 5000)).toMatch(/^The check failed after 5 seconds/);
  });
});
