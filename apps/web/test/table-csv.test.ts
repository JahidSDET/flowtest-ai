import { describe, expect, it } from 'vitest';
import { csvFileName, tableToCsv } from '../src/lib/table-csv';

describe('downloading a data table as CSV', () => {
  it('writes the column names and one line per row, with an empty cell kept', () => {
    expect(
      tableToCsv(
        ['user', 'code'],
        [
          { user: 'Zoë', code: '' },
          { user: 'say "hi", bo', code: '{{random.email}}' },
        ],
      ),
    ).toBe('\uFEFFuser,code\r\nZoë,\r\n"say ""hi"", bo",{{random.email}}\r\n');
  });
  it('stops a spreadsheet from running a value as a formula, but leaves numbers alone', () => {
    const one = (v: string) => tableToCsv(['a'], [{ a: v }]).split('\r\n')[1];
    expect(one('=1+1')).toBe("'=1+1");
    expect(one('@sum')).toBe("'@sum");
    expect(one('-cmd')).toBe("'-cmd");
    expect(one('-5')).toBe('-5');
    expect(one('+1 (555) 010-0100')).toBe('+1 (555) 010-0100');
  });
  it('makes a safe file name', () => {
    expect(csvFileName('Users: EU/US')).toBe('Users- EU-US.csv');
    expect(csvFileName('...')).toBe('data-table.csv');
  });
});
