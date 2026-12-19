'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Logo } from '@/components/logo';
import { WorkspaceSwitcher } from '@/components/workspace-switcher';
import { useKnownProjectId } from '@/lib/current-project';
import { useProject } from '@/lib/library';
import { t } from '@/lib/i18n';
import { safeUrl } from '@/lib/safe-url';
import { NAV_GROUPS, navHref } from '@/lib/nav';
import { useCan, useMe } from '@/lib/session';

const KEY = 'ft-sidebar';

/** The navigation list. Shared by the desktop sidebar and the phone drawer. */
export function SidebarContent({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const path = usePathname();
  const me = useMe().data;
  const isAdmin = useCan('org.settings');
  const projectId = useKnownProjectId();
  const kind = useProject(projectId ?? '').data?.kind;
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    // The public health endpoint reports the running version; no sign-in needed.
    fetch('/api/v1/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { version?: string } | null) => setVersion(h?.version ?? null))
      .catch(() => setVersion(null));
  }, []);
  return (
    <div className="flex h-full flex-col gap-4 p-3 text-sidebar-text">
      <Link
        href="/"
        onClick={onNavigate}
        className={`flex items-center gap-2 rounded-control px-2 py-1.5 text-white ${collapsed ? 'justify-center' : ''}`}
        aria-label={collapsed ? t('app.name') : undefined}
      >
        {safeUrl(me?.organization?.logo) ? (
          <>
            <img
              src={safeUrl(me?.organization?.logo)}
              alt=""
              className="h-7 max-w-24 object-contain"
            />
            {!collapsed && (
              <span className="text-lg font-semibold tracking-tight">{t('app.name')}</span>
            )}
          </>
        ) : (
          <Logo
            variant={collapsed ? 'mark' : 'full'}
            panel="always"
            className={collapsed ? 'size-9' : 'w-40'}
          />
        )}
      </Link>
      <WorkspaceSwitcher collapsed={collapsed} />
      <nav
        aria-label={t('nav.main')}
        className={`-mx-1 flex-1 space-y-4 px-1 ${collapsed ? '' : 'overflow-y-auto'}`}
      >
        {NAV_GROUPS.map((g) => {
          const items = g.items.filter(
            (i) =>
              (!i.adminOnly || isAdmin) &&
              !(i.uiOnly && kind === 'API') &&
              !(i.apiOnly && kind !== 'API'),
          );
          return (
            <div key={g.label}>
              {!collapsed && (
                <p className="mb-1 px-3 text-xs font-medium uppercase tracking-wider text-sidebar-muted">
                  {t(g.label)}
                </p>
              )}
              <ul className="space-y-1">
                {items.map((i) => {
                  const active = i.match(path);
                  const Icon = i.icon;
                  return (
                    <li key={i.label} className="group relative">
                      <Link
                        href={navHref(i, projectId)}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        aria-label={collapsed ? t(i.label) : undefined}
                        className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors motion-reduce:transition-none ${
                          active
                            ? 'bg-[var(--ft-sidebar-active)] text-[var(--ft-sidebar-active-text)]'
                            : 'hover:bg-sidebar-hover hover:text-white'
                        } ${collapsed ? 'justify-center' : ''}`}
                      >
                        <Icon
                          aria-hidden
                          className="size-[18px] shrink-0"
                          style={{ color: i.color }}
                        />
                        {!collapsed && <span className="truncate">{t(i.label)}</span>}
                      </Link>
                      {collapsed && (
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 hidden -translate-y-1/2 whitespace-nowrap rounded-control bg-surface px-2.5 py-1 text-xs font-medium text-text shadow-pop group-focus-within:block group-hover:block"
                        >
                          {t(i.label)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      {me && !collapsed && (
        <div className="rounded-control border border-sidebar-border px-3 py-2 text-xs">
          <p className="truncate font-medium text-white">{me.user.name}</p>
          <p className="truncate text-sidebar-muted">
            {me.organization?.name}
            {me.role ? ` · ${t(`role.${me.role}`)}` : ''}
          </p>
        </div>
      )}
      {version && !collapsed && (
        <p className="px-1 text-center text-xs text-sidebar-muted">
          {t('nav.version', { version })}
        </p>
      )}
    </div>
  );
}

/** Desktop sidebar: collapsible, and it remembers how you left it. Phones use the drawer instead. */
export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(localStorage.getItem(KEY) === '1'), []);
  function toggle() {
    setCollapsed(!collapsed);
    localStorage.setItem(KEY, collapsed ? '0' : '1');
  }
  return (
    <aside
      className={`sticky top-0 hidden h-dvh shrink-0 border-r border-sidebar-border bg-sidebar transition-[width] duration-200 motion-reduce:transition-none lg:block ${collapsed ? 'w-[4.5rem]' : 'w-64'}`}
    >
      <SidebarContent collapsed={collapsed} />
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
        className="absolute -right-3 top-5 z-10 grid size-7 place-items-center rounded-full border border-border bg-surface text-text shadow-card hover:bg-soft"
      >
        {collapsed ? (
          <ChevronsRight aria-hidden className="size-4" />
        ) : (
          <ChevronsLeft aria-hidden className="size-4" />
        )}
      </button>
    </aside>
  );
}
