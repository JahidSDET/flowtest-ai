'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/session';

export const GET_STARTED_KEY = 'flowtest.getStartedHidden';

export type Totals = { projects: number; tests: number; passedLast7Days: number };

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
