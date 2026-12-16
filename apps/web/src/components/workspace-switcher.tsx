'use client';
import Link from 'next/link';
import { Building2, ChevronsUpDown } from 'lucide-react';
import { Popover } from '@/components/ui/popover';
import { t } from '@/lib/i18n';
import { useMe } from '@/lib/session';

/** Shows the workspace (organization) you are in. An account belongs to one workspace today, so this lists its details and where to manage it. */
export function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const me = useMe().data;
  const org = me?.organization;
  if (!org) return null;
  return (
    <div className="relative">
      <Popover
        label={t('ws.label', { name: org.name })}
        triggerClassName={`!w-full !rounded-control border-sidebar-border !bg-sidebar-hover text-sidebar-text hover:!bg-sidebar-hover/80 ${collapsed ? '' : 'justify-between px-3'}`}
        width="w-64 left-0 right-auto"
        trigger={
          <span className="flex w-full items-center gap-2">
            <Building2 aria-hidden className="size-4 shrink-0" />
            {!collapsed && (
              <>
                <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">
                  {org.name}
                </span>
                <ChevronsUpDown aria-hidden className="size-4 shrink-0 opacity-70" />
              </>
            )}
          </span>
        }
      >
        <div className="p-2 text-text">
          <p className="text-xs text-muted">{t('ws.current')}</p>
          <p className="break-words font-medium">{org.name}</p>
          {me?.role && <p className="text-sm text-muted">{t(`role.${me.role}`)}</p>}
          <p className="mt-2 text-xs text-muted">{t('ws.one')}</p>
        </div>
        <Link
          href="/settings"
          className="block rounded-control px-3 py-2 text-sm text-text hover:bg-soft"
        >
          {t('ws.settings')}
        </Link>
        <Link
          href="/settings/members"
          className="block rounded-control px-3 py-2 text-sm text-text hover:bg-soft"
        >
          {t('nav.members')}
        </Link>
      </Popover>
    </div>
  );
}
