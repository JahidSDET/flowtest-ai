'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  CircleHelp,
  Keyboard,
  LogOut,
  Menu,
  Moon,
  RotateCcw,
  Search,
  Sun,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Logo } from '@/components/logo';
import { Popover } from '@/components/ui/popover';
import { RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { authPost, useMe } from '@/lib/session';
import { ThemeToggle, useTheme } from '@/components/theme-toggle';

const press = (init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent('keydown', init));

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
}

/** Failed runs from the dashboard data: the closest thing to an inbox this install has. */
function Notifications() {
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.GET('/api/v1/dashboard')).data,
  });
  const bad = (q.data?.recentRuns ?? []).filter((r) =>
    ['FAILED', 'ERROR', 'TIMED_OUT'].includes(r.status),
  );
  return (
    <Popover
      label={bad.length ? t('hdr.notifyCount', { n: String(bad.length) }) : t('hdr.notify')}
      trigger={
        <span className="relative">
          <Bell aria-hidden className="size-5" />
          {bad.length > 0 && (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-bad"
            />
          )}
        </span>
      }
    >
      <p className="px-3 py-2 text-sm font-semibold">{t('hdr.notifyTitle')}</p>
      {bad.length === 0 ? (
        <p className="px-3 pb-3 text-sm text-muted">{t('hdr.notifyNone')}</p>
      ) : (
        <ul>
          {bad.map((r) => (
            <li key={r.id}>
              <Link
                href={`/projects/${r.projectId}/runs/${r.id}`}
                className="flex items-center justify-between gap-2 rounded-control px-3 py-2 hover:bg-soft"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{r.testName}</span>
                  <span className="block truncate text-xs text-muted">{r.projectName}</span>
                </span>
                <RunStatusBadge status={r.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

export function AppHeader({ onMenu }: { onMenu: () => void }) {
  const me = useMe().data;
  const router = useRouter();
  const qc = useQueryClient();
  const { dark, toggle } = useTheme();
  if (!me) return null;
  async function signOut() {
    await authPost('sign-out', {});
    qc.clear();
    router.replace('/sign-in');
  }
  const row =
    'flex w-full items-center gap-2 rounded-control px-3 py-2.5 text-left text-sm hover:bg-soft';
  return (
    <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-surface/95 px-3 py-2 backdrop-blur sm:px-6">
      <button
        type="button"
        onClick={onMenu}
        aria-label={t('nav.open')}
        className="grid size-11 place-items-center rounded-control hover:bg-soft lg:hidden"
      >
        <Menu aria-hidden className="size-5" />
      </button>
      <Link href="/" aria-label={t('app.name')} className="shrink-0 lg:hidden">
        <Logo className="size-8" />
      </Link>
      <button
        type="button"
        onClick={() => press({ key: 'k', ctrlKey: true })}
        className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-border bg-background px-4 text-sm text-muted hover:border-accent sm:h-10 sm:max-w-md"
      >
        <Search aria-hidden className="size-4 shrink-0" />
        <span className="truncate">{t('palette.open')}</span>
        <kbd className="ml-auto hidden rounded border border-border px-1.5 text-xs sm:inline">
          Ctrl K
        </kbd>
      </button>
      <div className="ml-auto flex items-center gap-1">
        <ThemeToggle />
        <Notifications />
        <Popover label={t('hdr.help')} trigger={<CircleHelp aria-hidden className="size-5" />}>
          <button type="button" data-close className={row} onClick={() => press({ key: '?' })}>
            <Keyboard aria-hidden className="size-4" /> {t('hdr.shortcuts')}
          </button>
          <Link
            href="/"
            className={row}
            onClick={() => localStorage.removeItem('flowtest.tourDismissed')}
          >
            <RotateCcw aria-hidden className="size-4" /> {t('hdr.tourAgain')}
          </Link>
        </Popover>
        <Popover
          label={t('hdr.account', { name: me.user.name })}
          triggerClassName="!bg-[var(--ft-accent)] !text-[#0f1b1a] text-sm font-semibold"
          trigger={<span aria-hidden>{initials(me.user.name)}</span>}
        >
          <div className="px-3 py-2">
            <p className="break-words font-medium">{me.user.name}</p>
            <p className="break-words text-xs text-muted">
              {me.organization?.name}
              {me.role ? ` · ${t(`role.${me.role}`)}` : ''}
            </p>
          </div>
          <button type="button" className={row} onClick={toggle} aria-pressed={dark}>
            {dark ? (
              <Sun aria-hidden className="size-4" />
            ) : (
              <Moon aria-hidden className="size-4" />
            )}
            {dark ? t('theme.light') : t('theme.dark')}
          </button>
          <button type="button" data-close className={`${row} text-bad`} onClick={signOut}>
            <LogOut aria-hidden className="size-4" /> {t('nav.signOut')}
          </button>
        </Popover>
      </div>
    </header>
  );
}
