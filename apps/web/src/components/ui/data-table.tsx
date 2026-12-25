import type { ReactNode } from 'react';

type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** The row's title on phones, where each row becomes a card. */
  primary?: boolean;
  /** Hide this column on narrow tables to keep them calm. */
  hideBelow?: 'md' | 'lg';
  align?: 'right';
};

/** A real table from tablet width up; on phones each row becomes a card, so nothing scrolls sideways. */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  empty,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty?: ReactNode;
}) {
  if (rows.length === 0 && empty) return <>{empty}</>;
  const primary = columns.find((c) => c.primary) ?? columns[0]!;
  const hide = (c: Column<T>) =>
    c.hideBelow === 'lg'
      ? 'hidden lg:table-cell'
      : c.hideBelow === 'md'
        ? 'hidden md:table-cell'
        : '';
  return (
    <>
      <div className="ft-enter hidden overflow-x-auto rounded-card border border-border bg-surface shadow-card md:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-soft text-xs uppercase tracking-wide text-muted">
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={`px-4 py-3 font-semibold ${hide(c)} ${c.align === 'right' ? 'text-right' : ''}`}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={rowKey(r)} className="hover:bg-soft">
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`px-4 py-3 align-middle ${hide(c)} ${c.align === 'right' ? 'text-right' : ''}`}
                  >
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label={caption} className="space-y-3 md:hidden">
        {rows.map((r) => (
          <li
            key={rowKey(r)}
            className="rounded-card border border-border bg-surface p-4 shadow-card"
          >
            <div className="font-medium">{primary.cell(r)}</div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              {columns
                .filter((c) => c !== primary)
                .map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="text-xs text-muted">{c.header}</dt>
                    <dd className="break-words">{c.cell(r)}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
