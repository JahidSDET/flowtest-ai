import { describe, expect, it } from 'vitest';
import { TestDefinitionSchema } from './schema.js';
import { describeRows, noRowsMessage, pickRows } from './table-link.js';

const rows = [
  { Case: 'TC-1', Email: 'a@x.test' },
  { Case: ' TC-2 ', Email: 'b@x.test' },
  { Case: 'TC-1', Email: 'c@x.test' },
];

describe('which rows a test runs with', () => {
  it('uses every row when nothing is chosen', () => {
    expect(pickRows(rows).map((r) => r.number)).toEqual([1, 2, 3]);
  });
  it('picks one row by number and keeps its number', () => {
    expect(pickRows(rows, { kind: 'number', number: 2 })).toEqual([{ number: 2, row: rows[1] }]);
    expect(pickRows(rows, { kind: 'number', number: 9 })).toEqual([]);
  });
  it('picks every row whose column has the value, ignoring spaces around it', () => {
    const by = (value: string) =>
      pickRows(rows, { kind: 'match', column: 'Case', value }).map((r) => r.number);
    expect(by('TC-1')).toEqual([1, 3]);
    expect(by('TC-2')).toEqual([2]);
    expect(by('tc-1')).toEqual([]);
    expect(pickRows(rows, { kind: 'match', column: 'Gone', value: 'x' })).toEqual([]);
  });
  it('explains an empty pick', () => {
    expect(noRowsMessage('Users', 0)).toMatch(/has no rows/);
    expect(noRowsMessage('Users', 3, { kind: 'number', number: 9 })).toMatch(/row 9 .* 3 rows/);
    expect(noRowsMessage('Users', 3, { kind: 'match', column: 'Case', value: 'z' })).toMatch(
      /has "z" in the column "Case"/,
    );
    expect(describeRows({ kind: 'match', column: 'Case', value: 'z' })).toBe(
      'rows where Case is "z"',
    );
  });
  it('is an optional part of a test, so older tests stay valid', () => {
    const base = { schemaVersion: 1, steps: [], dataTableId: 't' };
    expect(TestDefinitionSchema.parse(base)).toEqual(base);
    expect(
      TestDefinitionSchema.safeParse({ ...base, dataRows: { kind: 'number', number: 0 } }).success,
    ).toBe(false);
  });
});
