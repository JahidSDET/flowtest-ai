import { describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { assertApi, hasWildcard, readJsonPath, type ApiExchange } from './api.js';

type Assert = Extract<Step, { type: 'apiAssert' }>;
const body = {
  items: [
    { id: 1, name: 'a' },
    { id: 2, name: 'b' },
  ],
  status: 'ok',
  total: 5,
};
const ex = (status = 200): ApiExchange => ({
  status,
  headers: { 'content-type': 'application/json' },
  bodyText: JSON.stringify(body),
  durationMs: 40,
  record: { request: { method: 'GET', url: 'http://x', headers: {} }, durationMs: 40 },
});
const check = (p: Partial<Assert>): Assert => ({
  id: 's',
  type: 'apiAssert',
  check: 'jsonPath',
  path: '',
  compare: 'equals',
  expected: '',
  ...p,
});
const passes = (p: Partial<Assert>, e = ex()) =>
  expect(() => assertApi(check(p), e, {})).not.toThrow();
const fails = (p: Partial<Assert>, msg: RegExp, e = ex()) =>
  expect(() => assertApi(check(p), e, {})).toThrow(msg);

describe('wildcard paths', () => {
  it('collects every match', () => {
    expect(readJsonPath(body, '$.items[*].id')).toEqual({ found: true, value: [1, 2] });
    expect(readJsonPath(body, '$.items.*.name')).toEqual({ found: true, value: ['a', 'b'] });
    expect(readJsonPath(body, '$.items[*].nope')).toEqual({ found: false, value: [] });
    expect(hasWildcard('$.a[*].b')).toBe(true);
    expect(hasWildcard('$.a[0].b')).toBe(false);
  });
  it('checks every value', () => {
    passes({ path: '$.items[*].id', compare: 'lessThan', expected: '3' });
    fails({ path: '$.items[*].id', compare: 'lessThan', expected: '2' }, /less than 2/);
    passes({ path: '$.items[*].name', compare: 'matches', expected: '^[ab]$' });
  });
});

describe('new checks', () => {
  it('not equals, greater than, not exists', () => {
    passes({ path: '$.status', compare: 'notEquals', expected: 'bad' });
    fails({ path: '$.status', compare: 'notEquals', expected: 'ok' }, /should not be ok/);
    passes({ path: '$.total', compare: 'greaterThan', expected: '4' });
    fails({ path: '$.total', compare: 'greaterThan', expected: '5' }, /greater than 5/);
    passes({ path: '$.gone', compare: 'notExists' });
    fails({ path: '$.status', compare: 'notExists' }, /should not be/);
  });
  it('regex, array length, one of', () => {
    passes({ path: '$.status', compare: 'matches', expected: '^o.$' });
    fails({ path: '$.status', compare: 'matches', expected: '^x' }, /does not match/);
    fails({ path: '$.status', compare: 'matches', expected: '(' }, /not a valid pattern/);
    passes({ path: '$.items', compare: 'lengthEquals', expected: '2' });
    fails({ path: '$.items', compare: 'lengthEquals', expected: '3' }, /has 2 items/);
    fails({ path: '$.total', compare: 'lengthEquals', expected: '3' }, /not a list/);
    passes({ check: 'status', compare: 'oneOf', expected: '200, 201' });
    fails({ check: 'status', compare: 'oneOf', expected: '201,204' }, /one of 201, 204/, ex(200));
  });
  it('JSON Schema', () => {
    const schema = JSON.stringify({
      type: 'object',
      required: ['items', 'status'],
      properties: {
        items: { type: 'array', items: { type: 'object', required: ['id'] } },
        total: { type: 'string' },
      },
    });
    fails({ path: '', compare: 'jsonSchema', expected: schema }, /at \/total must be string/);
    const ok = JSON.stringify({ type: 'object', required: ['items'] });
    passes({ path: '', compare: 'jsonSchema', expected: ok });
    fails({ path: '', compare: 'jsonSchema', expected: '{nope' }, /not valid JSON/);
    fails({ path: '$.gone', compare: 'jsonSchema', expected: ok }, /is missing/);
  });
});

describe('more response checks', () => {
  it('inRange for 2xx and numeric ranges', () => {
    passes({ check: 'status', compare: 'inRange', expected: '2xx' });
    passes({ check: 'status', compare: 'inRange', expected: '200-299' });
    fails({ check: 'status', compare: 'inRange', expected: '2xx' }, /between 200 and 299/, ex(404));
    fails({ check: 'status', compare: 'inRange', expected: 'abc' }, /not a range/);
    passes({ check: 'responseTime', compare: 'inRange', expected: '0-100' });
  });
  it('isType reads the JSON type', () => {
    passes({ path: '$.status', compare: 'isType', expected: 'string' });
    passes({ path: '$.total', compare: 'isType', expected: 'integer' });
    passes({ path: '$.total', compare: 'isType', expected: 'number' });
    passes({ path: '$.items', compare: 'isType', expected: 'array' });
    passes({ path: '$.items[*].id', compare: 'isType', expected: 'number' });
    fails({ path: '$.total', compare: 'isType', expected: 'string' }, /not a string/);
    fails({ path: '$.nope', compare: 'isType', expected: 'string' }, /missing/);
    fails({ path: '$.total', compare: 'isType', expected: 'date' }, /not a type/);
  });
  it('list length bounds', () => {
    passes({ path: '$.items', compare: 'lengthAtLeast', expected: '2' });
    passes({ path: '$.items', compare: 'lengthAtMost', expected: '2' });
    fails({ path: '$.items', compare: 'lengthAtLeast', expected: '3' }, /at least 3/);
    fails({ path: '$.items', compare: 'lengthAtMost', expected: '1' }, /at most 1/);
  });
  it('everyHas needs the field on each item', () => {
    passes({ path: '$.items', compare: 'everyHas', expected: 'id' });
    fails({ path: '$.items', compare: 'everyHas', expected: 'email' }, /Item 1.*"email"/);
    fails({ path: '$.status', compare: 'everyHas', expected: 'id' }, /not a list/);
  });
});
