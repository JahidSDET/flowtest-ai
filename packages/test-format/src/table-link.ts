import type { DataRows } from './schema.js';

/** Which rows of the linked data table a test runs with. Row numbers count from 1, as people see them. */
export function pickRows(
  rows: Record<string, string>[],
  choice?: DataRows,
): { number: number; row: Record<string, string> }[] {
  const all = rows.map((row, i) => ({ number: i + 1, row }));
  if (!choice) return all;
  if (choice.kind === 'number') return all.filter((r) => r.number === choice.number);
  const want = choice.value.trim();
  return all.filter((r) => (r.row[choice.column] ?? '').trim() === want);
}

/** Why no row was picked, with what to do about it. */
export function noRowsMessage(tableName: string, rowCount: number, choice?: DataRows): string {
  if (!choice || rowCount === 0)
    return `The data table "${tableName}" has no rows, so the test would not run at all. Add a row and try again.`;
  if (choice.kind === 'number')
    return `This test uses row ${choice.number} of the data table "${tableName}", but the table has ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}. Choose another row in the test and try again.`;
  return `No row of the data table "${tableName}" has "${choice.value}" in the column "${choice.column}". Change the table, or choose other rows in the test, and try again.`;
}

/** "all rows", "row 3" or 'rows where Case is "TC-105"', for lists and the history. */
export function describeRows(choice?: DataRows): string {
  if (!choice) return 'all rows';
  return choice.kind === 'number'
    ? `row ${choice.number}`
    : `rows where ${choice.column} is "${choice.value}"`;
}
