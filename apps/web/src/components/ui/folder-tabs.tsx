'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TAB_ICONS, type TabIconName } from './tab-icons';

export type TabTone = 'teal' | 'gold' | 'indigo';

export type FolderTab = {
  /** A page address, or "#section" to jump down the same page. */
  href: string;
  label: string;
  /** Colour family; one per section of the app, not one per tab. */
  tone: TabTone;
  icon?: TabIconName;
  /** True for the page you are on. Leave out for jump links. */
  active?: boolean;
};

/** A simple line icon in a small circle. Decorative: the label is the accessible name. */
export function TabIcon({ name }: { name: TabIconName }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,currentColor_14%,transparent)]"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        // Static markup from our own icon file, never user text.
        dangerouslySetInnerHTML={{ __html: TAB_ICONS[name] }}
      />
    </span>
  );
}

/** Classes for one tab. Set the tone class (ft-tone-*) on the tab or an ancestor. */
export function tabClass(active: boolean) {
  const base =
    'flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 text-sm transition-[background-color,box-shadow,filter] motion-reduce:transition-none';
  return active
    ? `${base} bg-gradient-to-b from-[var(--ta)] to-[color-mix(in_srgb,var(--ta)_88%,black)] font-semibold text-[var(--taf)] shadow-card`
    : `${base} bg-[var(--tb)] text-[var(--tf)] hover:bg-[var(--tbh)]`;
}

/** Row of pill tabs for navigation (links). */
export function FolderTabs({ tabs, label }: { tabs: FolderTab[]; label: string }) {
  return (
    <nav aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:px-0">
      {tabs.map((x) => {
        const cls = `ft-tone-${x.tone} ${tabClass(!!x.active)}`;
        const inner: ReactNode = (
          <>
            {x.icon && <TabIcon name={x.icon} />}
            {x.label}
          </>
        );
        return x.href.startsWith('#') ? (
          <a key={x.href} href={x.href} className={cls}>
            {inner}
          </a>
        ) : (
          <Link
            key={x.href}
            href={x.href}
            aria-current={x.active ? 'page' : undefined}
            className={cls}
          >
            {inner}
          </Link>
        );
      })}
    </nav>
  );
}

/** Pill tabs that switch a panel on the same page (role tablist, arrow keys move between tabs). */
export function TabList<T extends string>({
  items,
  value,
  onChange,
  tone = 'indigo',
  label,
  idPrefix,
  controls,
}: {
  items: { id: T; label: string; icon?: TabIconName }[];
  value: T;
  onChange: (id: T) => void;
  tone?: TabTone;
  label?: string;
  idPrefix?: string;
  controls?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`ft-tone-${tone} flex flex-wrap gap-2`}
      onKeyDown={(e) => {
        const i = items.findIndex((x) => x.id === value);
        const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
        if (n === null) return;
        e.preventDefault();
        const next = items[(n + items.length) % items.length]!;
        onChange(next.id);
        document.getElementById(`${idPrefix ?? 'tab'}-${next.id}`)?.focus();
      }}
    >
      {items.map((x) => (
        <button
          key={x.id}
          id={`${idPrefix ?? 'tab'}-${x.id}`}
          type="button"
          role="tab"
          aria-selected={value === x.id}
          aria-controls={controls}
          tabIndex={value === x.id ? 0 : -1}
          onClick={() => onChange(x.id)}
          className={tabClass(value === x.id)}
        >
          {x.icon && <TabIcon name={x.icon} />}
          {x.label}
        </button>
      ))}
    </div>
  );
}
