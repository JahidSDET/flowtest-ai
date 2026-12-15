'use client';
import Link from 'next/link';
import { useState } from 'react';
import { t, type MessageKey } from '@/lib/i18n';

const items: { href: string; label: MessageKey }[] = [
  { href: '/', label: 'nav.dashboard' },
  { href: '/projects', label: 'nav.projects' },
  { href: '/recorder', label: 'nav.recorder' },
  { href: '/settings', label: 'nav.settings' },
  { href: '/settings/members', label: 'nav.members' },
  { href: '/settings/audit', label: 'nav.audit' },
];

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <nav
      aria-label="Main"
      className={`flex flex-col border-r border-border bg-surface p-3 transition-all ${collapsed ? 'w-16' : 'w-60'}`}
    >
      <div className="mb-4 flex items-center justify-between">
        {!collapsed && <span className="font-semibold">{t('app.name')}</span>}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
          className="rounded-md border border-border px-2 py-1 text-sm"
        >
          {collapsed ? '»' : '«'}
        </button>
      </div>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              className="block rounded-md px-3 py-2 text-sm hover:bg-background"
              title={t(i.label)}
            >
              {collapsed ? t(i.label).charAt(0) : t(i.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
