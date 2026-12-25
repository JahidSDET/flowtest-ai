'use client';
import { usePathname } from 'next/navigation';
import { FolderTabs } from '@/components/ui/folder-tabs';
import { t } from '@/lib/i18n';
import { navColor } from '@/lib/nav';

/** The two parts of Get started: the steps, and the ready-made prompt templates. */
export function GetStartedTabs() {
  const path = usePathname();
  const color = navColor('nav.getStarted');
  return (
    <FolderTabs
      label={t('gs.tabsLabel')}
      tabs={[
        { href: '/get-started', label: t('gs.tabSteps'), color, active: path === '/get-started' },
        {
          href: '/get-started/prompts',
          label: t('gs.tabPrompts'),
          color,
          active: path === '/get-started/prompts',
        },
      ]}
    />
  );
}
