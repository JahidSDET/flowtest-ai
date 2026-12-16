/** Loading placeholder. The shimmer stops for people who prefer reduced motion (see globals.css). */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`rounded-control bg-[linear-gradient(90deg,var(--ft-neutral-soft)_25%,var(--ft-surface-soft)_50%,var(--ft-neutral-soft)_75%)] bg-[length:200%_100%] motion-safe:animate-[ft-shimmer_1.4s_linear_infinite] ${className}`}
    />
  );
}

export function LoadingSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  );
}
