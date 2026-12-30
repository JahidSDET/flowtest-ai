import { describe, expect, it } from 'vitest';
import { claudeRequest, plainReason, safePageUrl } from '../src/lib/failure-reason';

const step = (error: string | null, description = 'Click Sign in') => ({
  description,
  error,
  pageUrl: 'https://x.test/login?token=secret#a',
  locator: 'role button named "Sign in"',
});

describe('plainReason', () => {
  it('names the button when it was not found', () => {
    expect(
      plainReason(
        step('Could not find the element within 15 seconds. Check that the page shows it.'),
      ),
    ).toBe('The button was not found, so the page may have changed.');
  });
  it('explains a changed text', () => {
    expect(
      plainReason(
        step(
          'The check failed. Expected "Hi" but the page had "Hello". Update the expected value or fix the page.',
        ),
      ),
    ).toContain('expected "Hi"');
  });
  it('uses the API status', () => {
    expect(plainReason({ ...step(null), api: { response: { status: 404 } } })).toContain('404');
  });
  it('returns null when unclear', () => {
    expect(plainReason(step('Something odd'))).toBeNull();
  });
});

describe('claudeRequest', () => {
  it('drops query strings and keeps the ask', () => {
    const text = claudeRequest({
      testName: 'Login',
      step: step('Something odd'),
      position: 2,
      logs: [{ kind: 'error', text: 'boom' }],
      runUrl: 'https://f.test/runs/1',
    });
    expect(safePageUrl('https://x.test/a?b=1')).toBe('https://x.test/a');
    expect(text).not.toContain('secret');
    expect(text).toContain('3. Click Sign in');
    expect(text).toContain('FlowTest connector');
  });
});
