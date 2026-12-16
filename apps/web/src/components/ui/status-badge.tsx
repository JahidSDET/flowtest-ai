import { CheckCircle2, CircleDashed, Clock, Loader2, MinusCircle, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';

export type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'neutral';

const tones: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok',
  bad: 'bg-bad-soft text-bad',
  warn: 'bg-warn-soft text-warn',
  info: 'bg-info-soft text-info',
  neutral: 'bg-neutral-soft text-muted',
};
const icons: Record<Tone, ReactNode> = {
  ok: <CheckCircle2 aria-hidden className="size-3.5" />,
  bad: <XCircle aria-hidden className="size-3.5" />,
  warn: <Clock aria-hidden className="size-3.5" />,
  info: <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />,
  neutral: <CircleDashed aria-hidden className="size-3.5" />,
};

/** A pill with an icon and words, so status never depends on colour alone. */
export function StatusBadge({
  tone,
  children,
  icon,
}: {
  tone: Tone;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}
    >
      {icon === undefined ? icons[tone] : icon}
      {children}
    </span>
  );
}

export const SkippedIcon = <MinusCircle aria-hidden className="size-3.5" />;
