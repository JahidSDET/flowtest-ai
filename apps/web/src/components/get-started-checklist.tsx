'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Compass } from 'lucide-react';
import { Button, Card, buttonClass } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

export const GET_STARTED_KEY = 'flowtest.getStartedHidden';

type Totals = { projects: number; tests: number; passedLast7Days: number };

/**
 * Which of the four first steps are finished, worked out from what really exists.
 * "Connected" counts a signed-in app (Claude or Codex) or an access token, so terminal users are covered too.
 */
export function useSetupProgress(totals: Totals) {
  const me = useMe().data;
  const canSeeTokens = useCan('audit.view');
  const orgId = me?.organization?.id;
  const tokens = useQuery({
    queryKey: ['api-tokens', orgId, false],
    enabled: Boolean(orgId) && canSeeTokens,
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/api-tokens', {
          params: { path: { orgId: orgId ?? '' }, query: { includeRevoked: 'false' } },
        })
      ).data?.items ?? [],
  });
  const apps = useQuery({
    queryKey: ['connected-apps'],
    queryFn: async () => (await api.GET('/api/v1/connected-apps')).data?.items ?? [],
  });
  const steps = [
    { id: 1, done: totals.projects > 0 },
    { id: 2, done: (tokens.data?.length ?? 0) > 0 || (apps.data?.length ?? 0) > 0 },
    { id: 3, done: totals.tests > 0 },
    { id: 4, done: totals.passedLast7Days > 0 },
  ];
  return {
    steps,
    doneCount: steps.filter((s) => s.done).length,
    loading: apps.isPending || (canSeeTokens && tokens.isPending),
  };
}

/** A short checklist on the dashboard. It goes away when every step is done, or when the person hides it. */
export function GetStartedChecklist({ totals }: { totals: Totals }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => setHidden(localStorage.getItem(GET_STARTED_KEY) === '1'), []);
  const { steps, doneCount, loading } = useSetupProgress(totals);
  if (hidden || loading || doneCount === steps.length) return null;
  return (
    <Card className="border-primary/40 bg-soft">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-medium">
            <Compass aria-hidden className="size-4 text-primary" /> {t('gs.dash.title')}
            <span className="text-xs font-normal text-muted">
              {t('gs.progress', { done: String(doneCount), total: String(steps.length) })}
            </span>
          </h2>
          <ol className="mt-2 space-y-1 text-sm">
            {steps.map((s) => (
              <li key={s.id} className={`flex items-start gap-2 ${s.done ? 'text-muted' : ''}`}>
                {s.done ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
                ) : (
                  <span
                    aria-hidden
                    className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-border text-[10px]"
                  >
                    {s.id}
                  </span>
                )}
                <span className={s.done ? 'line-through' : ''}>
                  {t(`gs.dash.s${s.id}` as 'gs.dash.s1')}
                </span>
                {s.done && <span className="sr-only"> {t('gs.done')}</span>}
              </li>
            ))}
          </ol>
          <Link href="/get-started" className={buttonClass('primary', 'mt-3')}>
            {t('gs.dash.open')}
          </Link>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            localStorage.setItem(GET_STARTED_KEY, '1');
            setHidden(true);
          }}
        >
          {t('gs.dash.dismiss')}
        </Button>
      </div>
    </Card>
  );
}
