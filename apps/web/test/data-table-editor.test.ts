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

  it('keeps values in their rows when a cell is empty', () => {
    const columns = ['user', 'code'];
    const rows = [
      { user: 'ann', code: '' },
      { user: 'bo', code: 'X1' },
      { user: '', code: 'X2' },
    ];
    expect(fromPairs(toPairs(columns, rows))).toEqual({ columns, rows });
  });

  it('keeps a value with line breaks on one line', () => {
    const rows = [
      { a: 'one\ntwo', b: '1' },
      { a: 'three', b: '2' },
    ];
    expect(fromPairs(toPairs(['a', 'b'], rows)).rows).toEqual([
      { a: 'one two', b: '1' },
      { a: 'three', b: '2' },
    ]);
  });

  it('gives no rows when nothing is typed', () => {
    expect(fromPairs([{ key: 'email', values: '' }])).toEqual({ columns: ['email'], rows: [] });
  });
});
