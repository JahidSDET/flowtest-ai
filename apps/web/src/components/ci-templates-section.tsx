'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/form';
import { api } from '@/lib/api';
import { ciTemplate, type CiProvider } from '@/lib/ci-templates';
import { t } from '@/lib/i18n';
import { suiteOptions, useSuites } from '@/lib/library';

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';

export function CiSection({ projectId }: { projectId: string }) {
  const suites = useSuites(projectId).data ?? [];
  const tests = useQuery({
    queryKey: ['schedule-tests', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/tests', {
          params: { path: { projectId }, query: { limit: 100 } },
        })
      ).data?.items ?? [],
  });
  const [provider, setProvider] = useState<CiProvider>('github');
  const [kind, setKind] = useState<'test' | 'suite'>('suite');
  const [id, setId] = useState('');
  const [copied, setCopied] = useState(false);
  const names =
    kind === 'test'
      ? new Map((tests.data ?? []).map((x) => [x.id, x.name]))
      : new Map(suiteOptions(suites).map((x) => [x.id, x.label]));
  const appUrl = typeof window === 'undefined' ? '' : window.location.origin;
  const text = id
    ? ciTemplate(provider, { kind, id, name: names.get(id) ?? '' }, appUrl).replace(
        'FLOWTEST_PROJECT:-',
        `FLOWTEST_PROJECT:-${projectId}`,
      )
    : '';
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium">{t('int.ciTitle')}</h2>
      <p className="text-sm text-muted">{t('int.ciIntro')}</p>
      <Card className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm font-medium">
            {t('int.ciProvider')}
            <select
              className={`${selectClass} mt-1`}
              value={provider}
              onChange={(e) => setProvider(e.target.value as CiProvider)}
            >
              <option value="github">GitHub Actions</option>
              <option value="gitlab">GitLab CI</option>
              <option value="jenkins">Jenkins</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t('sched.target')}
            <div className="mt-1 flex gap-2">
              <select
                className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as 'test' | 'suite');
                  setId('');
                }}
              >
                <option value="suite">{t('sched.targetSuite')}</option>
                <option value="test">{t('sched.targetTest')}</option>
              </select>
              <select className={selectClass} value={id} onChange={(e) => setId(e.target.value)}>
                <option value="" />
                {[...names].map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>
        <p className="text-xs text-muted">{t('int.ciTokenHelp')}</p>
        {text && (
          <>
            <pre className="max-h-96 overflow-auto rounded border border-border bg-background p-3 text-xs">
              {text}
            </pre>
            <Button
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(text);
                setCopied(true);
              }}
            >
              {copied ? t('int.ciCopied') : t('int.ciCopy')}
            </Button>
          </>
        )}
      </Card>
    </section>
  );
}
