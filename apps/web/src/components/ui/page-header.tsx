import type { ReactNode } from 'react';
import { Breadcrumbs, type Crumb } from '@/components/breadcrumbs';

/** Every page starts with this: breadcrumbs, one h1, a short description and the main action. */
export function PageHeader({
  title,
  icon,
  description,
  crumbs,
  actions,
}: {
  title: string;
  /** Small decoration shown before the title (hidden from screen readers). */
  icon?: ReactNode;
  description?: string;
  crumbs?: Crumb[];
  actions?: ReactNode;
}) {
  return (
    <header className="ft-enter mb-6 space-y-2">
      {crumbs && crumbs.length > 0 && <Breadcrumbs items={crumbs} />}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 break-words text-[1.75rem] font-bold leading-tight tracking-tight">
            {icon && (
              <span aria-hidden className="flex items-center gap-1">
                {icon}
              </span>
            )}
            {title}
          </h1>
          {description && (
            <p className="mt-1.5 max-w-2xl text-[0.9375rem] leading-relaxed text-muted">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
