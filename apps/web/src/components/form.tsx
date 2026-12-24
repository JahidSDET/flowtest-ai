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

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'ghost' | 'ghostDanger';
/** Old names, kept so branches written before the rename still compile. */
type LegacyVariant = 'plain' | 'danger';

const base =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-control px-4 py-2 text-sm font-medium transition-transform active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100';

// One place that decides what a button looks like, so links styled as buttons match <Button>.
// Hover on filled buttons uses brightness, not opacity, to keep axe contrast.
const variantStyles: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-contrast hover:brightness-90',
  secondary: 'ft-btn-soft border border-border bg-surface hover:bg-soft',
  destructive: 'ft-btn-soft border border-bad/40 bg-surface text-bad hover:bg-bad-soft',
  ghost: '!px-2 !py-1 text-muted hover:bg-soft hover:text-text',
  ghostDanger: '!px-2 !py-1 bg-bad-soft text-bad hover:bg-bad hover:text-white',
};

export function buttonClass(
  variant: ButtonVariant | LegacyVariant = 'primary',
  className = '',
): string {
  if (variant === 'plain') variant = 'secondary';
  if (variant === 'danger') variant = 'destructive';
  return `${base} ${variantStyles[variant]} ${className}`.trim();
}

export function Button({
  variant = 'primary',
  className = '',
  ...p
}: {
  variant?: ButtonVariant | LegacyVariant;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={buttonClass(variant, className)} />;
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
