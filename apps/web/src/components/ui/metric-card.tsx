import type { ReactNode } from 'react';

/** One headline number with an icon and a plain-words note. `hint` is read by screen readers too. */
export function MetricCard({
  label,
  value,
  icon,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  hint?: string;
  tone?: 'neutral' | 'ok' | 'bad' | 'info';
}) {
  const chip = {
    neutral: 'bg-neutral-soft text-text',
    ok: 'bg-ok-soft text-ok',
    bad: 'bg-bad-soft text-bad',
    info: 'bg-info-soft text-info',
  }[tone];
  return (
    <div className="h-full rounded-card border border-border bg-surface p-4 shadow-card transition-shadow hover:shadow-pop motion-reduce:transition-none">
      <div className="flex items-start justify-between gap-2">
        <dl className="min-w-0">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums tracking-tight">{value}</dd>
        </dl>
        <span className={`grid size-8 shrink-0 place-items-center rounded-control ${chip}`}>
          {icon}
        </span>
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}
