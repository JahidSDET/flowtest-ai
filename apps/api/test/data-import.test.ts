import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { parseCsv, parseTable } from '../src/library/data-import.js';

describe('data import', () => {
  it('reads quoted CSV with commas, quotes and line breaks', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n"two\nlines",z\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', 'z'],
    ]);
  });
  it('detects semicolons and tabs and strips a BOM', () => {
    expect(parseCsv('\uFEFFa;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\tb\r\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
  it('renames headers so tests can use them as variables', async () => {
    const r = await parseTable('csv', 'First name,2nd,,First name\nAnn,1,y,x\n');
    expect(r.columns).toEqual(['First_name', 'c_2nd', 'column_3', 'First_name_2']);
    expect(r.notes.length).toBe(4);
    expect(r.rows[0]).toEqual({ First_name: 'Ann', c_2nd: '1', column_3: 'y', First_name_2: 'x' });
  });
  it('reads a list of JSON objects and fills gaps', async () => {
    const r = await parseTable('json', '[{"u":"a","n":1},{"u":"b","ok":true}]');
    expect(r.columns).toEqual(['u', 'n', 'ok']);
    expect(r.rows).toEqual([
      { u: 'a', n: '1', ok: '' },
      { u: 'b', n: '', ok: 'true' },
    ]);
  });
  it('reads an Excel sheet by name', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('One').addRows([['x'], ['1']]);
    wb.addWorksheet('Two').addRows([['user', 'age'], ['ann', 30], [], ['bo', 41]]);
    const b64 = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const r = await parseTable('xlsx', b64, 'Two');
    expect(r.rows).toEqual([
      { user: 'ann', age: '30' },
      { user: 'bo', age: '41' },
    ]);
    await expect(parseTable('xlsx', b64, 'Nope')).rejects.toThrow(/no sheet named/);
  });
  it('puts a value with line breaks on one line and says so', async () => {
    const r = await parseTable('csv', 'a,b\n"one\ntwo",x\n');
    expect(r.rows).toEqual([{ a: 'one two', b: 'x' }]);
    expect(r.notes).toEqual(['1 value had line breaks; they are now spaces.']);
  });
  it('takes off the apostrophe that keeps spreadsheets from running a value', async () => {
    const r = await parseTable('csv', "a,b\n'=1+1,'quoted'\n");
    expect(r.rows).toEqual([{ a: '=1+1', b: "'quoted'" }]);
  });
  it('explains problems', async () => {
    await expect(parseTable('csv', '\n\n')).rejects.toThrow(/empty/);
    await expect(parseTable('json', '{oops')).rejects.toThrow(/not valid JSON/);
    await expect(parseTable('csv', 'a\n' + '1\n'.repeat(1001))).rejects.toThrow(/limit is 1000/);
  });
});
