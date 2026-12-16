import type { ReactNode } from 'react';
import { StatusBadge, type Tone } from '@/components/ui/status-badge';

export type TimelineItem = {
  id: string;
  title: string;
  detail?: ReactNode;
  when: string;
  tone?: Tone;
  toneLabel?: string;
};

/** A vertical list of events, newest first, each with a time and an optional status word. */
export function TestTimeline({ items, label }: { items: TimelineItem[]; label: string }) {
  return (
    <ol aria-label={label} className="relative space-y-4 border-l border-border pl-5">
      {items.map((i) => (
        <li key={i.id} className="relative">
          <span
            aria-hidden
            className="absolute -left-[26px] top-1.5 size-2.5 rounded-full border-2 border-surface bg-accent"
          />
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 break-words text-sm font-medium">{i.title}</p>
            {i.tone && i.toneLabel && <StatusBadge tone={i.tone}>{i.toneLabel}</StatusBadge>}
          </div>
          {i.detail && <p className="text-xs text-muted">{i.detail}</p>}
          <p className="text-xs text-muted">{i.when}</p>
        </li>
      ))}
    </ol>
  );
}
