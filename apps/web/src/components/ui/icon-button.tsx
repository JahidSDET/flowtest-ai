import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** A small square button that shows an icon. The label is its tooltip and its accessible name. */
export function IconButton({
  label,
  tone = 'plain',
  children,
  ...p
}: {
  label: string;
  tone?: 'plain' | 'danger';
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title'>) {
  return (
    <button
      type="button"
      {...p}
      aria-label={label}
      title={label}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-control text-muted transition-colors hover:bg-soft disabled:opacity-40 disabled:hover:bg-transparent ${tone === 'danger' ? 'hover:text-bad' : 'hover:text-foreground'}`}
    >
      {children}
    </button>
  );
}
