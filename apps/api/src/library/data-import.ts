import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';

export type ImportFormat = 'csv' | 'xlsx' | 'json';
export type Parsed = { columns: string[]; rows: Record<string, string>[]; notes: string[] };

const MAX_ROWS = 1000;
const MAX_COLUMNS = 50;
const MAX_CELL = 1000;

function bad(message: string): never {
  throw new BadRequestException(message);
}

/** Reads one delimited text file (RFC 4180 quoting, BOM, comma / semicolon / tab) into grid rows. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch: string) => {
    let n = 0;
    let q = false;
    for (const c of firstLine) {
      if (c === '"') q = !q;
      else if (!q && c === ch) n++;
    }
    return n;
  };
  const delimiter = ([',', ';', '\t'] as const).reduce(
    (best, d) => (count(d) > count(best) ? d : best),
    ',',
  );
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    cell = '';
    out.push(row);
    row = [];
  };
  while (i < src.length) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
    i++;
  }
  if (quoted)
    bad('A quoted value in the file never closes. Add the missing closing quote and try again.');
  if (cell !== '' || row.length > 0) endRow();
  return out;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const iso = v.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return '';
    return JSON.stringify(v);
  }
  return String(v);
}

async function readXlsx(
  base64: string,
  sheet?: string,
): Promise<{ grid: string[][]; notes: string[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(base64, 'base64') as unknown as ArrayBuffer);
  } catch {
    bad(
      'That file could not be read as an Excel workbook. Save it as .xlsx (not .xls) and try again.',
    );
  }
  const names = wb.worksheets.map((w) => w.name);
  const ws = sheet ? wb.getWorksheet(sheet) : wb.worksheets[0];
  if (!ws) {
    bad(
      sheet
        ? `The workbook has no sheet named "${sheet}". Sheets in this file: ${names.join(', ')}.`
        : 'The workbook has no sheets.',
    );
  }
  const notes =
    names.length > 1
      ? [
          `Read the sheet "${ws.name}" (other sheets: ${names.filter((n) => n !== ws.name).join(', ')}).`,
        ]
      : [];
  const grid: string[][] = [];
  const width = ws.actualColumnCount;
  ws.eachRow({ includeEmpty: true }, (r) => {
    const cells: string[] = [];
    for (let c = 1; c <= Math.max(width, ws.columnCount); c++)
      cells.push(cellText(r.getCell(c).value));
    grid.push(cells);
  });
  return { grid, notes };
}

function jsonText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

function jsonGrid(text: string): string[][] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    bad('That file is not valid JSON. Check for a missing comma or bracket and try again.');
  }
  if (!Array.isArray(data) && data && typeof data === 'object') {
    const inner = Object.values(data).find((x) => Array.isArray(x));
    if (inner) data = inner;
  }
  if (!Array.isArray(data) || data.length === 0)
    bad(
      'Use a JSON list of rows, for example [{"user":"ann","pass":"x"}, {"user":"bo","pass":"y"}].',
    );
  if (data.every((r) => Array.isArray(r))) return (data as unknown[][]).map((r) => r.map(jsonText));
  if (data.some((r) => !r || typeof r !== 'object' || Array.isArray(r)))
    bad(
      'Every item in the JSON list must be an object like {"column":"value"}, or every item a list of values.',
    );
  const objs = data as Record<string, unknown>[];
  const keys: string[] = [];
  for (const o of objs) for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k);
  return [keys, ...objs.map((o) => keys.map((k) => jsonText(o[k])))];
}

/** Turns a header like "First name" into a column name the tests can use as {{First_name}}. */
function cleanHeaders(raw: string[], notes: string[]): string[] {
  const used = new Set<string>();
  return raw.map((h, i) => {
    let name = h
      .trim()
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (name === '') name = `column_${i + 1}`;
    if (!/^[A-Za-z_]/.test(name)) name = `c_${name}`;
    name = name.slice(0, 76);
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name}_${n}`;
    used.add(unique);
    if (unique !== h.trim())
      notes.push(`Column "${h.trim() || `#${i + 1}`}" is called ${unique} in tests.`);
    return unique;
  });
}

export async function parseTable(
  format: ImportFormat,
  content: string,
  sheet?: string,
): Promise<Parsed> {
  const notes: string[] = [];
  let grid: string[][];
  if (format === 'csv') grid = parseCsv(content);
  else if (format === 'json') grid = jsonGrid(content);
  else {
    const r = await readXlsx(content, sheet);
    grid = r.grid;
    notes.push(...r.notes);
  }
  grid = grid.filter((r) => r.some((c) => c.trim() !== ''));
  if (grid.length === 0)
    bad('The file is empty. Put the column names in the first row and the values below.');
  const head = grid[0]!;
  let width = head.length;
  while (width > 0 && head[width - 1]!.trim() === '') width--;
  if (width === 0) bad('The first row has no column names. Put the column names in the first row.');
  if (width > MAX_COLUMNS)
    bad(
      `The file has ${width} columns; the limit is ${MAX_COLUMNS}. Remove columns you do not need.`,
    );
  const columns = cleanHeaders(head.slice(0, width), notes);
  const body = grid.slice(1);
  if (body.length > MAX_ROWS)
    bad(
      `The file has ${body.length} rows; the limit is ${MAX_ROWS}. Split it into several files and import each as its own table.`,
    );
  let joined = 0;
  const rows = body.map((r, ri) =>
    Object.fromEntries(
      columns.map((c, ci) => {
        // A CSV made by FlowTest marks values that look like formulas with an apostrophe.
        const cell = r[ci] ?? '';
        const raw = format === 'csv' ? cell.replace(/^'(?=[=+\-@\t])/, '') : cell;
        // The table editor shows one value per line, so a value itself stays on one line.
        const v = raw.replace(/\s*[\r\n]+\s*/g, ' ');
        if (v !== raw) joined++;
        if (v.length > MAX_CELL)
          bad(
            `Row ${ri + 2}, column "${c}" is longer than ${MAX_CELL} characters. Shorten that value and try again.`,
          );
        return [c, v];
      }),
    ),
  );
  if (joined > 0)
    notes.push(
      `${joined === 1 ? '1 value' : `${joined} values`} had line breaks; they are now spaces.`,
    );
  return { columns, rows, notes };
}
