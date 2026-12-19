'use client';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ErrorNote } from '@/components/form';
import { AuditCard } from '@/components/audit-card';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

export default function Page() {
  const me = useMe().data;
  const allowed = useCan('audit.view');
  return (
    <div className="max-w-4xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.admin'), href: '/admin' },
          { label: t('audit.title') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('audit.title')}</h1>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      {me?.organization && allowed && <AuditCard defaultOpen />}
    </div>
  );
}
