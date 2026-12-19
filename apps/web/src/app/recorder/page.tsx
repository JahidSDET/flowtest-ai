'use client';
import { useState } from 'react';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card } from '@/components/form';
import { t, type MessageKey } from '@/lib/i18n';

const steps: { title: MessageKey; lines: MessageKey[] }[] = [
  {
    title: 'recorder.installTitle',
    lines: ['recorder.install1', 'recorder.install2', 'recorder.install3'],
  },
  { title: 'recorder.connectTitle', lines: ['recorder.connect1', 'recorder.connect2'] },
  {
    title: 'recorder.recordTitle',
    lines: ['recorder.record1', 'recorder.record2', 'recorder.record3', 'recorder.record4'],
  },
];

export default function Page() {
  const [copied, setCopied] = useState(false);
  // The address people type into the extension is the address they are using right now.
  const address = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <div className="max-w-3xl space-y-6">
      <Breadcrumbs
        items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.recorder') }]}
      />
      <h1 className="text-2xl font-semibold">{t('recorder.title')}</h1>
      <p className="text-sm text-muted">{t('recorder.intro')}</p>
      {steps.map((s) => (
        <Card key={s.title}>
          <h2 className="mb-2 font-semibold">{t(s.title)}</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {s.lines.map((l) => (
              <li key={l}>{t(l)}</li>
            ))}
          </ul>
          {s.title === 'recorder.connectTitle' && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <code className="rounded-md border border-border bg-background px-3 py-2 text-sm">
                {address}
              </code>
              <Button
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(address);
                  setCopied(true);
                }}
              >
                {copied ? t('recorder.addressCopied') : t('common.copy')}
              </Button>
            </div>
          )}
        </Card>
      ))}
      <p className="text-xs text-muted">{t('recorder.limits')}</p>
    </div>
  );
}
