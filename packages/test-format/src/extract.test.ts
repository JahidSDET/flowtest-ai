import { describe, expect, it } from 'vitest';
import { extractPart, extractProblem, ExtractSchema } from './extract.js';

const e = (o: object) => ExtractSchema.parse(o);

describe('extractPart', () => {
  const msg = 'Here is the order number 555 for you. Total: 1,250.50 USD';
  it('finds the first number', () => {
    expect(extractPart(msg, e({ mode: 'number' }))).toBe('555');
    expect(extractPart('Total: -12.5', e({ mode: 'number' }))).toBe('-12.5');
    expect(extractPart('none', e({ mode: 'number' }))).toBeNull();
  });
  it('takes text after, before and between phrases', () => {
    expect(extractPart(msg, e({ mode: 'after', text: 'order number' }))).toMatch(/^555 for you/);
    expect(extractPart(msg, e({ mode: 'before', text: ' for' }))).toBe(
      'Here is the order number 555',
    );
    expect(extractPart(msg, e({ mode: 'between', text: 'number ', endText: ' for' }))).toBe('555');
    expect(extractPart(msg, e({ mode: 'between', text: 'zzz', endText: 'qqq' }))).toBeNull();
  });
  it('treats phrases literally, not as patterns', () => {
    expect(extractPart('a.b (1)', e({ mode: 'after', text: '(' }))).toBe('1)');
  });
  it('takes characters from a position or from the end', () => {
    expect(extractPart('ABCDEFG', e({ mode: 'characters', from: 2, to: 4 }))).toBe('BCD');
    expect(extractPart('ABC', e({ mode: 'characters', from: 2, to: 9 }))).toBe('BC');
    expect(extractPart('ABC', e({ mode: 'characters', from: 5, to: 6 }))).toBeNull();
    expect(extractPart('ABCDEFG', e({ mode: 'last', count: 3 }))).toBe('EFG');
    expect(extractPart('AB', e({ mode: 'last', count: 3 }))).toBe('AB');
  });
  it('keeps the first group of a pattern, or the whole match', () => {
    expect(extractPart('Order #1234 created', e({ mode: 'pattern', text: 'Order #(\\d+)' }))).toBe(
      '1234',
    );
    expect(extractPart('Order #1234 created', e({ mode: 'pattern', text: '\\d+' }))).toBe('1234');
  });
});

describe('extractProblem', () => {
  it('says what is missing', () => {
    expect(extractProblem(e({ mode: 'after' }))).toMatch(/phrase/);
    expect(extractProblem(e({ mode: 'between', text: 'a' }))).toMatch(/both/);
    expect(extractProblem(e({ mode: 'characters', from: 5, to: 2 }))).toMatch(/last/);
    expect(extractProblem(e({ mode: 'pattern', text: '(' }))).toMatch(/not valid/);
    expect(extractProblem(e({ mode: 'number' }))).toBe('');
  });
});
