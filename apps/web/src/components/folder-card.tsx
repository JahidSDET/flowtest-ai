import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';

/** One folder-style card, the same look as the suite cards. Used by Admin and Integrations. */
export function FolderCard({
  href,
  icon: Icon,
  title,
  help,
  meta,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  help: string;
  meta?: string;
}) {
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-border bg-surface shadow-card">
      <Link
        href={href}
        className="flex min-w-0 flex-1 flex-col gap-2 rounded-card p-4 hover:bg-soft"
      >
        <span className="inline-flex items-center gap-2 break-words font-medium">
          <Icon aria-hidden className="size-4 shrink-0 text-muted" />
          {title}
        </span>
        <span className="text-sm text-muted">{help}</span>
        {meta && <span className="text-sm text-muted">{meta}</span>}
      </Link>
    </li>
  );
}
