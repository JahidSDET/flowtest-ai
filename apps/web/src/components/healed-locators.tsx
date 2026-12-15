'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';

export const locatorText = (l: { kind: string; value: string; name?: string | undefined }) =>
  `${t(`heal.kind.${l.kind}` as MessageKey)} "${l.value}"${l.name ? ` ${t('heal.named')} "${l.name}"` : ''}`;

/** Locators that stopped matching in recent runs, with one click to make the working one the first choice. */
export function HealedLocators({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const canWrite = useCan('tests.write');
  const [error, setError] = useState<string>();
  const list = useQuery({
    queryKey: ['healed', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/healed-locators', {
          params: { path: { projectId } },
        })
      ).data?.items ?? [],
  });
  const items = list.data ?? [];
  if (items.length === 0) return null;

  async function apply(i: (typeof items)[number]) {
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/healed-locators/apply', {
      params: { path: { projectId } },
      body: {
        ...(i.testId ? { testId: i.testId } : {}),
        ...(i.stepGroupId ? { stepGroupId: i.stepGroupId } : {}),
        stepId: i.stepId,
        locator: i.to,
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['healed', projectId] });
  }
  return (
    <Card>
      <h2 className="mb-1 font-medium">{t('heal.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('heal.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      <ul className="space-y-3">
        {items.map((i) => (
          <li key={i.key} className="rounded-md border border-border p-3 text-sm">
            <p className="font-medium">
              {i.testId ? (
                <Link className="underline" href={`/projects/${projectId}/tests/${i.testId}`}>
                  {i.testName}
                </Link>
              ) : (
                <Link
                  className="underline"
                  href={`/projects/${projectId}/step-groups/${i.stepGroupId}`}
                >
                  {t('heal.group', { name: i.stepGroupName ?? '' })}
                </Link>
              )}
              <span className="font-normal text-muted"> · {i.stepDescription}</span>
            </p>
            <p className="mt-1 text-xs text-muted">
              {t('heal.change', { from: locatorText(i.from), to: locatorText(i.to) })}{' '}
              {t('heal.count', { n: String(i.count) })}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {canWrite && <Button onClick={() => void apply(i)}>{t('heal.apply')}</Button>}
              <Link
                className="rounded-md border border-border px-3 py-2 text-sm"
                href={`/projects/${projectId}/runs/${i.lastRunId}`}
              >
                {t('heal.seeRun')}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
