'use client';
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Sidebar } from '@/components/sidebar';
import { ThemeToggle } from '@/components/theme-toggle';
import { authPost, useMe, useSetupStatus } from '@/lib/session';
import { t } from '@/lib/i18n';

const PUBLIC = ['/setup', '/sign-in', '/accept-invite', '/reset-password'];

/** Public pages render alone. Everything else needs a session; signed-out visitors are sent to sign in (or to setup on a fresh install). */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(`${p}/`));
  const me = useMe();
  const setup = useSetupStatus();

  useEffect(() => {
    if (isPublic || me.isPending || setup.isPending) return;
    if (setup.data && !setup.data.setupComplete) router.replace('/setup');
    else if (me.data === null) router.replace('/sign-in');
  }, [isPublic, me.isPending, me.data, setup.isPending, setup.data, router]);

  if (isPublic) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
        <div className="flex items-center justify-between">
          <span className="text-lg font-semibold">{t('app.name')}</span>
          <ThemeToggle />
        </div>
        {children}
      </div>
    );
  }
  if (!me.data) return <p className="p-6 text-muted">{t('common.loading')}</p>;

  async function signOut() {
    await authPost('sign-out', {});
    qc.clear();
    router.replace('/sign-in');
  }
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-end gap-3 border-b border-border bg-surface px-6 py-3">
          <span className="text-sm text-muted">
            {me.data.user.name}
            {me.data.role ? ` · ${t(`role.${me.data.role}`)}` : ''}
          </span>
          <button
            type="button"
            onClick={signOut}
            className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-background"
          >
            {t('nav.signOut')}
          </button>
          <ThemeToggle />
        </header>
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
