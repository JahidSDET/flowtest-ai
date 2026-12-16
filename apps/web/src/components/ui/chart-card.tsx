import type { ReactNode } from 'react';

/** A white card for a chart. `summary` is the text version of the chart for screen readers. */
export function ChartCard({
  title,
  summary,
  children,
  action,
}: {
  title: string;
  summary: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="rounded-panel border border-border bg-surface p-5 shadow-card">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      <figure className="m-0">
        {children}
        <figcaption className="mt-2 text-xs text-muted">{summary}</figcaption>
      </figure>
    </section>
  );
}
