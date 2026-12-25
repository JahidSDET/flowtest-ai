'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, ErrorNote } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Project settings: which test signs in, for the tests that start already signed in. */
export function SignInSettings({
  projectId,
  signInTestId,
  canWrite,
}: {
  projectId: string;
  signInTestId: string | null;
  canWrite: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string>();
  const tests = useQuery({
    queryKey: ['tests', projectId, 'sign-in-picker'],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId }, query: { archived: 'exclude', limit: 100 } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data.items;
    },
  });
  async function choose(testId: string | null) {
    setError(undefined);
    const res = await api.PUT('/api/v1/projects/{projectId}/sign-in', {
      params: { path: { projectId } },
      body: { testId },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('signin.saved'));
    await qc.invalidateQueries({ queryKey: ['project', projectId] });
    await qc.invalidateQueries({ queryKey: ['projects'] });
  }
  async function forget() {
    setError(undefined);
    const res = await api.DELETE('/api/v1/projects/{projectId}/saved-login', {
      params: { path: { projectId } },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('signin.forgotten'));
  }
  return (
    <Card>
      <h2 className="mb-1 font-medium">{t('signin.setTitle')}</h2>
      <p className="mb-3 text-sm text-muted">{t('signin.setHelp')}</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          {t('signin.setLabel')}
          <select
            className="mt-1 block min-w-64 rounded-md border border-border bg-surface px-3 py-2 text-sm"
            value={signInTestId ?? ''}
            disabled={!canWrite}
            onChange={(e) => void choose(e.target.value || null)}
          >
            <option value="">{t('signin.setNone')}</option>
            {(tests.data ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        {canWrite && signInTestId && (
          <Button variant="secondary" onClick={() => void forget()}>
            {t('signin.forget')}
          </Button>
        )}
      </div>
      {signInTestId && <p className="mt-2 text-xs text-muted">{t('signin.forgetHelp')}</p>}
    </Card>
  );
}
