import { ApiStatus } from '@/components/api-status';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { t } from '@/lib/i18n';

export default function DashboardPage() {
  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: t('nav.dashboard') }]} />
      <h1 className="text-2xl font-semibold">{t('dashboard.title')}</h1>
      <p className="text-muted">{t('dashboard.empty')}</p>
      <ApiStatus />
    </div>
  );
}
