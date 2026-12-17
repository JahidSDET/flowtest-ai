'use client';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Workflow, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { CommandPalette } from '@/components/command-palette';
import { ShortcutsDialog } from '@/components/shortcuts-dialog';
import { AppHeader } from '@/components/app-header';
import { Sidebar, SidebarContent } from '@/components/sidebar';
import { ResponsiveDrawer } from '@/components/ui/responsive-drawer';
import { ContextPanelProvider, ContextPanelSlot } from '@/components/ui/right-context-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { ThemeToggle } from '@/components/theme-toggle';
import { useMe, useSetupStatus } from '@/lib/session';
import { readableOn, isSafeAccent } from '@/lib/color';
import { t } from '@/lib/i18n';

/** `/oauth` pages render alone and handle signing in themselves (they keep the request address). */
const PUBLIC = ['/setup', '/sign-in', '/accept-invite', '/reset-password', '/oauth'];

/** Public pages render alone. Everything else needs a session; signed-out visitors are sent to sign in (or to setup on a fresh install). */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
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
      <div className="grid min-h-dvh place-items-center bg-sidebar p-4">
        <div className="w-full max-w-md space-y-4 rounded-panel bg-background p-6 shadow-pop sm:p-8">
          <div className="flex items-center gap-2">
            <span className="grid size-9 place-items-center rounded-control bg-sidebar text-[var(--ft-accent)]">
              <Workflow aria-hidden className="size-5" />
            </span>
            <span className="text-lg font-semibold tracking-tight">{t('app.name')}</span>
            <span className="ml-auto">
              <ThemeToggle />
            </span>
          </div>
          {children}
        </div>
      </div>
    );
  }
  if (!me.data) {
    return (
      <div className="p-6" role="status">
        <Skeleton className="h-8 w-48" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }

  // Branding changes the accent color only; text on it is chosen for contrast, and unsafe colors are ignored.
  const accent = me.data.organization?.accentColor;
  const brand =
    accent && isSafeAccent(accent)
      ? ({
          '--ft-primary': accent,
          '--ft-primary-contrast': readableOn(accent).text,
        } as CSSProperties)
      : undefined;
  return (
    <ContextPanelProvider>
      <div className="flex min-h-dvh" style={brand}>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
        >
          {t('nav.skip')}
        </a>
        <CommandPalette />
        <ShortcutsDialog />
        <Sidebar />
        <ResponsiveDrawer open={drawer} onClose={() => setDrawer(false)} title={t('nav.main')} bare>
          <div className="relative h-full bg-sidebar">
            <button
              type="button"
              onClick={() => setDrawer(false)}
              aria-label={t('common.close')}
              className="absolute right-2 top-3 z-10 grid size-11 place-items-center rounded-control text-sidebar-text hover:bg-sidebar-hover"
            >
              <X aria-hidden className="size-5" />
            </button>
            <SidebarContent onNavigate={() => setDrawer(false)} />
          </div>
        </ResponsiveDrawer>
        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader onMenu={() => setDrawer(true)} />
          <div className="flex w-full min-w-0 flex-1 flex-col gap-5 p-4 sm:p-6 xl:flex-row">
            <main id="main" className="min-w-0 flex-1">
              {children}
            </main>
            <ContextPanelSlot />
          </div>
        </div>
      </div>
    </ContextPanelProvider>
  );
}
