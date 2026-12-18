/** The FlowTest mark: a small colourful square. Decorative, because the name is written next to it. */
export function Logo({ className = 'size-8' }: { className?: string }) {
  return (
    <img src="/logo.svg" alt="" aria-hidden className={`shrink-0 rounded-control ${className}`} />
  );
}
