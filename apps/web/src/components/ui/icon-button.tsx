'use client';
import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';

/**
 * A small square button that shows an icon. The label is its tooltip and its accessible name.
 * The tooltip is drawn above the button in the page body, so no scrolling or clipped parent can cut it.
 */
export function IconButton({
  label,
  tip: shortTip,
  tone = 'plain',
  children,
  ...p
}: {
  label: string;
  /** A shorter text for the visible tooltip; the label stays the accessible name. */
  tip?: string;
  tone?: 'plain' | 'danger';
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title'>) {
  const [tip, setTip] = useState<{ x: number; y: number }>();
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ x: r.left + r.width / 2, y: r.top });
  };
  return (
    <>
      <button
        type="button"
        {...p}
        aria-label={label}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={() => setTip(undefined)}
        onFocus={(e) => show(e.currentTarget)}
        onBlur={() => setTip(undefined)}
        onClick={(e) => {
          setTip(undefined);
          p.onClick?.(e);
        }}
        className={`inline-flex h-7 w-7 items-center justify-center rounded-control text-muted transition-colors hover:bg-soft disabled:opacity-40 disabled:hover:bg-transparent ${tone === 'danger' ? 'hover:text-bad' : 'hover:text-text'}`}
      >
        {children}
      </button>
      {tip && <Tip x={tip.x} y={tip.y} label={shortTip ?? label} />}
    </>
  );
}

/** The same look as IconButton, for a link that opens another page. */
export function IconLink({
  label,
  tip: shortTip,
  href,
  children,
}: {
  label: string;
  /** A shorter text for the visible tooltip; the label stays the accessible name. */
  tip?: string;
  href: string;
  children: ReactNode;
}) {
  const [tip, setTip] = useState<{ x: number; y: number }>();
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ x: r.left + r.width / 2, y: r.top });
  };
  return (
    <>
      <Link
        href={href}
        aria-label={label}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={() => setTip(undefined)}
        onFocus={(e) => show(e.currentTarget)}
        onBlur={() => setTip(undefined)}
        className="inline-flex h-7 w-7 items-center justify-center rounded-control text-muted transition-colors hover:bg-soft hover:text-text"
      >
        {children}
      </Link>
      {tip && <Tip x={tip.x} y={tip.y} label={shortTip ?? label} />}
    </>
  );
}

function Tip({ x, y, label }: { x: number; y: number; label: string }) {
  return createPortal(
    <span
      role="tooltip"
      style={{
        position: 'fixed',
        left: Math.min(Math.max(x, 60), window.innerWidth - 60),
        top: y - 6,
        transform: 'translate(-50%, -100%)',
      }}
      className="pointer-events-none z-50 whitespace-nowrap rounded-control border border-border bg-text px-2.5 py-1.5 text-xs font-medium text-background shadow-pop"
    >
      {label}
    </span>,
    document.body,
  );
}
