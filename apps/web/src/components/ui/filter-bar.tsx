import type { ReactNode } from 'react';

/** Search and filters in one wrapping row, full width controls on phones. */
export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div
      role="search"
      className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center [&_select]:w-full sm:[&_select]:w-auto"
    >
      {children}
    </div>
  );
}
