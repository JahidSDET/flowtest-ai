import { Breadcrumbs } from '@/components/breadcrumbs';
import { t } from '@/lib/i18n';

export default function Page() {
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.settings') }]}
      />
      <h1 className="text-2xl font-semibold">{t('nav.settings')}</h1>
      <p className="text-muted">Coming in a later milestone.</p>
    </div>
  );
}
