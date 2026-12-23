import Link from 'next/link';

export type Crumb = { label: string; href?: string };

/** The path at the top of a page, on a light strip tinted with the color of the section it is in. */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="ft-crumbs text-sm text-text">
      <ol className="flex flex-wrap gap-x-2">
        {items.map((c, i) => (
          <li key={c.label} className="flex min-w-0 gap-2">
            {c.href && i < items.length - 1 ? (
              <Link href={c.href} className="min-w-0 break-words py-0.5 hover:underline">
                {c.label}
              </Link>
            ) : (
              <span aria-current="page" className="min-w-0 break-words py-0.5 font-semibold">
                {c.label}
              </span>
            )}
            {i < items.length - 1 && (
              <span aria-hidden className="py-0.5 text-muted">
                /
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
