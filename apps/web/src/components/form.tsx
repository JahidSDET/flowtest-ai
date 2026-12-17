import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  // Pages with the same label twice (Settings has two Email fields) pass their own id.
  const id = input.id ?? `f-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="w-full rounded-control border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted"
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Button({
  variant = 'primary',
  className = '',
  ...p
}: {
  variant?: 'primary' | 'plain' | 'danger' | 'ghostDanger';
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const styles = {
    primary: 'bg-primary text-primary-contrast shadow-sm hover:brightness-90',
    plain: 'border border-border bg-surface hover:bg-soft',
    danger: 'border border-border bg-surface text-bad hover:bg-bad-soft',
    ghostDanger: 'px-2 py-1 text-muted hover:bg-bad-soft hover:text-bad',
  }[variant];
  return (
    <button
      type="button"
      {...p}
      className={`min-h-10 rounded-control px-4 py-2 text-sm font-medium transition-transform active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 ${styles} ${className}`}
    />
  );
}

export function ErrorNote({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded-control border border-bad/40 bg-bad-soft px-3 py-2 text-sm text-bad"
    >
      {children}
    </p>
  );
}

export function Card({
  children,
  className = '',
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={`rounded-card border border-border bg-surface p-5 shadow-card ${className}`}
    >
      {children}
    </section>
  );
}
