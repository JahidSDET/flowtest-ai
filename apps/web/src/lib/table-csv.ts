/** Numbers and phone numbers such as -5 or +1 555 0100 are harmless in a spreadsheet and stay as typed. */
const PLAIN_NUMBER = /^[+-][\d\s().-]*$/;

/**
 * Excel would run a value that starts like a formula, so it gets a leading apostrophe. Importing the
 * file into FlowTest takes the apostrophe off again.
 */
function guard(value: string): string {
  return /^[=+\-@\t]/.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value;
}
function cell(value: string): string {
  const v = guard(value);
  return /[",;\n\r\t]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** A data table as CSV: column names first, then one line per row. The BOM makes Excel read UTF-8. */
export function tableToCsv(columns: string[], rows: Record<string, string>[]): string {
  const lines = [columns, ...rows.map((r) => columns.map((c) => r[c] ?? ''))];
  return `\uFEFF${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** "Sign-in users" becomes "Sign-in users.csv", without characters that file systems refuse. */
export function csvFileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>]+/g, '-').replace(/^[.\s]+|[.\s]+$/g, '');
  return `${clean || 'data-table'}.csv`;
}
