import { describe, expect, it } from 'vitest';
import { fromPairs, toPairs } from '../src/components/data-table-editor';

describe('data table Key / Value lines', () => {
  it('shows each column as a key with its values, one per line', () => {
    const rows = [
      { email: 'a@x.test', role: 'admin' },
      { email: 'b@x.test', role: '' },
    ];
    expect(toPairs(['email', 'role'], rows)).toEqual([
      { key: 'email', values: 'a@x.test\nb@x.test' },
      { key: 'role', values: 'admin' },
    ]);
  });

  it('turns lines back into the same columns and rows, so old tables keep working', () => {
    const columns = ['email', 'role'];
    const rows = [
      { email: 'a@x.test', role: 'admin' },
      { email: 'b@x.test', role: '' },
    ];
    expect(fromPairs(toPairs(columns, rows))).toEqual({ columns, rows });
  });

  it('skips blank keys and blank lines, and pads shorter keys', () => {
    expect(
      fromPairs([
        { key: ' name ', values: 'one\n\n two ' },
        { key: '', values: 'ignored' },
        { key: 'flag', values: 'yes' },
      ]),
    ).toEqual({
      columns: ['name', 'flag'],
      rows: [
        { name: 'one', flag: 'yes' },
        { name: 'two', flag: '' },
      ],
    });
  });

  it('gives no rows when nothing is typed', () => {
    expect(fromPairs([{ key: 'email', values: '' }])).toEqual({ columns: ['email'], rows: [] });
  });
});
