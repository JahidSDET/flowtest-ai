import { Search } from 'lucide-react';
import type { InputHTMLAttributes } from 'react';

export function SearchInput({
  label,
  className = '',
  ...p
}: { label: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'aria-label'>) {
  return (
    <div className={`relative ${className}`}>
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
      />
      <input
        {...p}
        type="search"
        aria-label={label}
        className="w-full rounded-control border border-border bg-surface py-2 pl-9 pr-3 text-sm placeholder:text-muted"
      />
    </div>
  );
}
