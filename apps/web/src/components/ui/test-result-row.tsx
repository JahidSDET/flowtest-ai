import type { ReactNode } from 'react';
import { StatusBadge, type Tone } from '@/components/ui/status-badge';

/** One test result in a list: name, status word, optional note (shown as plain text, never as HTML). */
export function TestResultRow({
  name,
  tone,
  statusLabel,
  note,
  trailing,
}: {
  name: string;
  tone: Tone;
  statusLabel: string;
  note?: string | null;
  trailing?: ReactNode;
}) {
  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium">{name}</p>
        {note && <p className="line-clamp-2 break-words text-xs text-muted">{note}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {trailing}
        <StatusBadge tone={tone}>{statusLabel}</StatusBadge>
      </div>
    </li>
  );
}
