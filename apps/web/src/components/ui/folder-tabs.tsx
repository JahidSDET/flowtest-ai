import Link from 'next/link';
import type { CSSProperties } from 'react';

export type FolderTab = {
  /** A page address, or "#section" to jump down the same page. */
  href: string;
  label: string;
  /** The tab's own accent colour. */
  color: string;
  /** True for the page you are on. Leave out for jump links. */
  active?: boolean;
};

/**
 * Tabs shaped like the tabs of a folder: rounded top corners, each with its own colour, and the open one
 * filled and joined to the page below it. The text stays the normal text colour so it is readable in both themes;
 * the colour is the stripe on top and the tint behind.
 */
export function FolderTabs({ tabs, label }: { tabs: FolderTab[]; label: string }) {
  return (
    <nav
      aria-label={label}
      className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 pt-1 sm:mx-0 sm:px-0"
    >
      {tabs.map((x) => {
        const cls = `ft-tab -mb-px flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-t-lg border border-b-0 border-t-[3px] px-4 text-sm transition-colors motion-reduce:transition-none ${
          x.active
            ? 'border-x-border border-b-surface bg-surface font-semibold text-text'
            : 'border-x-transparent bg-[color-mix(in_srgb,var(--tab)_14%,transparent)] text-text/80 hover:bg-[color-mix(in_srgb,var(--tab)_26%,transparent)] hover:text-text'
        }`;
        const dataActive = x.active ? { 'data-active': '' } : {};
        const style = { '--tab': x.color, borderTopColor: x.color } as CSSProperties;
        return x.href.startsWith('#') ? (
          <a key={x.href} href={x.href} className={cls} style={style} {...dataActive}>
            {x.label}
          </a>
        ) : (
          <Link
            key={x.href}
            href={x.href}
            aria-current={x.active ? 'page' : undefined}
            className={cls}
            style={style}
            {...dataActive}
          >
            {x.label}
          </Link>
        );
      })}
    </nav>
  );
}
