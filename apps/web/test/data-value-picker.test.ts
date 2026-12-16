import { describe, expect, it } from 'vitest';
import { suggestColumn } from '../src/components/data-value-picker';

describe('suggestColumn', () => {
  it('turns a label into a valid column name', () => {
    expect(suggestColumn('Email address', [])).toBe('email_address');
    expect(suggestColumn('123 Phone!', [])).toBe('phone');
  });
  it('falls back to value and avoids names already in the table', () => {
    expect(suggestColumn(undefined, [])).toBe('value');
    expect(suggestColumn('email', ['email', 'email_2'])).toBe('email_3');
  });
});
