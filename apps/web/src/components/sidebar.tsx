'use client';
import Link from 'next/link';
import { useState } from 'react';
import { t, type MessageKey } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

const items: { href: string; label: MessageKey }[] = [
  { href: '/', label: 'nav.dashboard' },
  { href: '/projects', label: 'nav.projects' },
  { href: '/recorder', label: 'nav.recorder' },
  { href: '/settings', label: 'nav.settings' },
  { href: '/settings/members', label: 'nav.members' },
  { href: '/settings/audit', label: 'nav.audit' },
];
const adminItems: { href: string; label: MessageKey }[] = [
  { href: '/settings/ai', label: 'nav.ai' },
  { href: '/admin', label: 'nav.admin' },
];

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const org = useMe().data?.organization;
  const isAdmin = useCan('org.settings');
  const links = isAdmin ? [...items, ...adminItems] : items;
  return (
    <nav
      aria-label="Main"
      className={`flex flex-col border-r border-border bg-surface p-3 transition-all ${collapsed ? 'w-16' : 'w-60'}`}
    >
      <div className="mb-4 flex items-center justify-between">
        {!collapsed && (
          <span className="flex items-center gap-2 font-semibold">
            {org?.logo && <img src={org.logo} alt="" className="h-6 max-w-24 object-contain" />}
            {t('app.name')}
          </span>
        )}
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
        {links.map((i) => (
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
