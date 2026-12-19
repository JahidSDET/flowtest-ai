'use client';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ErrorNote } from '@/components/form';
import { MembersCard } from '@/components/members-card';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

export default function Page() {
  const me = useMe().data;
  const allowed = useCan('org.settings');
  return (
    <div className="max-w-3xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.admin'), href: '/admin' },
          { label: t('members.title') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('members.title')}</h1>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      {me?.organization && allowed && <MembersCard />}
    </div>
  );
}
