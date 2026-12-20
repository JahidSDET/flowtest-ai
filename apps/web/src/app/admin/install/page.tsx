'use client';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Command } from '@/components/connect-claude';
import { Card, ErrorNote } from '@/components/form';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

const RAW = 'https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install';
const TRY = `curl -fsSL ${RAW}/quick-install.sh | bash`;
const DOMAIN = `curl -fsSL ${RAW}/quick-install.sh | bash -s -- --host flowtest.example.com`;
const UPDATE = 'cd ~/flowtest && ./backup.sh && docker compose pull && docker compose up -d';

/** Copy-paste steps to put FlowTest on another computer or server. Plain language, no jargon. */
export default function Page() {
  const me = useMe().data;
  const allowed = useCan('org.settings');
  return (
    <div className="max-w-3xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.admin'), href: '/admin' },
          { label: t('install.title') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('install.title')}</h1>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      {allowed && (
        <>
          <p className="text-sm text-muted">{t('install.intro')}</p>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('install.needTitle')}</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>{t('install.need1')}</li>
              <li>{t('install.need2')}</li>
              <li>{t('install.need3')}</li>
            </ul>
          </Card>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('install.tryTitle')}</h2>
            <p className="mb-2 text-sm text-muted">{t('install.tryHelp')}</p>
            <Command text={TRY} />
          </Card>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('install.domainTitle')}</h2>
            <p className="mb-2 text-sm text-muted">{t('install.domainHelp')}</p>
            <Command text={DOMAIN} />
          </Card>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('install.checkTitle')}</h2>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>{t('install.check1')}</li>
              <li>{t('install.check2')}</li>
              <li>{t('install.check3')}</li>
            </ol>
          </Card>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('install.settingsTitle')}</h2>
            <p className="text-sm text-muted">{t('install.settingsHelp')}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              <li>{t('install.set1')}</li>
              <li>{t('install.set2')}</li>
              <li>{t('install.set3')}</li>
            </ul>
          </Card>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('install.updateTitle')}</h2>
            <p className="mb-2 text-sm text-muted">{t('install.updateHelp')}</p>
            <Command text={UPDATE} />
          </Card>
        </>
      )}
    </div>
  );
}
