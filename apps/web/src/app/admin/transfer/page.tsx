'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BundleSchema } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useCan, useMe } from '@/lib/session';

export default function Page() {
  const me = useMe().data;
  const allowed = useCan('org.settings');
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function download() {
    setError(undefined);
    setBusy(true);
    const res = await api.GET('/api/v1/admin/bundle');
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `flowtest-bundle-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setNote(t('transfer.downloaded'));
  }

  async function upload(f: File | undefined) {
    if (!f) return;
    setError(undefined);
    setNote(undefined);
    let parsed;
    try {
      parsed = BundleSchema.safeParse(JSON.parse(await f.text()));
    } catch {
      return setError(t('transfer.notJson'));
    }
    if (!parsed.success) return setError(t('transfer.notBundle'));
    setBusy(true);
    const res = await api.POST('/api/v1/admin/bundle', { body: parsed.data });
    setBusy(false);
    if (file.current) file.current.value = '';
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries();
    setNote(
      t('transfer.done', {
        projects: String(res.data.projects),
        tests: String(res.data.tests),
      }) +
        (res.data.renamed.length
          ? ` ${t('transfer.renamed', { names: res.data.renamed.join(', ') })}`
          : '') +
        (res.data.secretsToEnter
          ? ` ${t('transfer.secrets', { n: String(res.data.secretsToEnter) })}`
          : ''),
    );
  }

  return (
    <div className="max-w-2xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.admin'), href: '/admin' },
          { label: t('transfer.title') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('transfer.title')}</h1>
      <p className="text-sm text-muted">{t('transfer.intro')}</p>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm">
          {note}
        </p>
      )}
      {allowed && (
        <>
          <Card>
            <h2 className="mb-1 font-medium">{t('transfer.exportTitle')}</h2>
            <p className="mb-3 text-sm text-muted">{t('transfer.exportHint')}</p>
            <Button onClick={download} disabled={busy}>
              {t('transfer.exportButton')}
            </Button>
          </Card>
          <Card>
            <h2 className="mb-1 font-medium">{t('transfer.importTitle')}</h2>
            <p className="mb-3 text-sm text-muted">{t('transfer.importHint')}</p>
            <label className="block text-sm font-medium" htmlFor="bundle-file">
              {t('transfer.chooseFile')}
            </label>
            <input
              id="bundle-file"
              ref={file}
              type="file"
              accept="application/json,.json"
              disabled={busy}
              onChange={(e) => void upload(e.target.files?.[0])}
              className="mt-1 block text-sm"
            />
          </Card>
        </>
      )}
    </div>
  );
}
