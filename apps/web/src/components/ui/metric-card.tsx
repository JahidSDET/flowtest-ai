import Link from 'next/link';
import type { ReactNode } from 'react';

/** One headline number with an icon and a plain-words note. `hint` is read by screen readers too. */
export function MetricCard({
  label,
  value,
  icon,
  hint,
  tone = 'neutral',
  href,
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  hint?: string;
  tone?: 'neutral' | 'ok' | 'bad' | 'info';
  /** Makes the whole card a link to the page that lists these things. */
  href?: string;
}) {
  const chip = {
    neutral: 'bg-neutral-soft text-text',
    ok: 'bg-ok-soft text-ok',
    bad: 'bg-bad-soft text-bad',
    info: 'bg-info-soft text-info',
  }[tone];
  const card = (
    <div className="ft-enter h-full rounded-card border border-border bg-surface p-4 shadow-card transition-shadow hover:shadow-pop motion-reduce:transition-none">
      <div className="flex items-start justify-between gap-2">
        <dl className="min-w-0">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="mt-2 font-display text-3xl font-bold tabular-nums tracking-tight">
            {value}
          </dd>
        </dl>
        <span className={`grid size-8 shrink-0 place-items-center rounded-control ${chip}`}>
          {icon}
        </span>
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
  if (!href) return card;
  return (
    <Link
      href={href}
      className="block h-full rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {card}
    </Link>
  );
}
