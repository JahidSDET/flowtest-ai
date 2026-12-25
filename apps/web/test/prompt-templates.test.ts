import { describe, expect, it } from 'vitest';
import {
  buildOneTestPrompt,
  buildSuitePrompt,
  emptyCommon,
  looksLikeSecret,
  type OneTestForm,
  type SuiteForm,
} from '../src/lib/prompt-templates';

const one = (p: Partial<OneTestForm> = {}): OneTestForm => ({
  ...emptyCommon(),
  project: 'Shop website',
  environment: 'Staging',
  suite: 'Checkout',
  testName: 'Customer can place an order',
  page: '/cart, press Place order',
  kind: 'works',
  checks: ['success', 'address'],
  alsoCheck: '',
  ...p,
});
const suite = (p: Partial<SuiteForm> = {}): SuiteForm => ({
  ...emptyCommon(),
  project: 'Shop website',
  suite: 'Checkout',
  basedOn: 'feature',
  subject: 'Checkout',
  depth: 'standard',
  ordered: true,
  maxTests: '',
  ...p,
});

describe('one test prompt', () => {
  it('carries the choices', () => {
    const x = buildOneTestPrompt(one());
    expect(x).toContain('project "Shop website" (environment Staging)');
    expect(x).toContain('called "Customer can place an order" in the suite "Checkout"');
    expect(x).toContain('a success message shows, the web address changes');
    expect(x).toContain('already signed in');
    expect(x).toContain('random data');
    expect(x).toContain('run it and tell me the result');
  });
  it('can only create, or run three times', () => {
    expect(buildOneTestPrompt(one({ whenDone: 'create' }))).toContain('Do not run it');
    expect(buildOneTestPrompt(one({ whenDone: 'stable' }))).toContain('run it 3 times');
  });
  it('uses the environment login, never a password', () => {
    const x = buildOneTestPrompt(one({ signIn: 'own' }));
    expect(x).toContain('{{username}} and {{password}}');
    expect(x).toContain('Never type passwords');
  });
  it('names a data table and typed values', () => {
    expect(buildOneTestPrompt(one({ testData: 'table', tableName: 'Users' }))).toContain('"Users"');
    expect(buildOneTestPrompt(one({ testData: 'typed', typedData: 'coupon SAVE10' }))).toContain(
      'coupon SAVE10.',
    );
  });
});

describe('suite prompt', () => {
  it('sizes and orders the suite', () => {
    const x = buildSuitePrompt(suite());
    expect(x).toContain('suite "Checkout" with about 8 tests for the feature Checkout');
    expect(x).toContain('ordered');
    expect(x).toContain('stop on the first failure');
    expect(x).toContain('run the suite');
  });
  it('lets the AI name the suite when the name is empty', () => {
    expect(buildSuitePrompt(suite({ suite: '' }))).toContain(
      'a suite (choose a clear name for it)',
    );
  });
  it('a typed maximum wins', () => {
    expect(buildSuitePrompt(suite({ maxTests: '5' }))).toContain('about 5 tests');
  });
  it('pages are plural for a list', () => {
    expect(buildSuitePrompt(suite({ basedOn: 'page', subject: '/a, /b' }))).toContain(
      'pages /a, /b',
    );
  });
  it('asks first when switched on', () => {
    expect(buildSuitePrompt(suite({ askFirst: true }))).toContain('up to 3 questions');
  });
});

describe('secret warning', () => {
  it('catches passwords and long keys, not plain notes', () => {
    expect(looksLikeSecret('password: hunter2')).toBe(true);
    expect(looksLikeSecret('key ' + 'a'.repeat(40))).toBe(true);
    expect(looksLikeSecret('coupon SAVE10 lowers the total')).toBe(false);
  });
});
