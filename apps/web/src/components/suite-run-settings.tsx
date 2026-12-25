'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorNote } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

type Suite = { id: string; ordered: boolean; stopOnFailure: boolean; loginTestId: string | null };

/**
 * How a suite runs: side by side (default) or one after another in the listed order, and which test
 * signs in so the others can start already signed in.
 */
export function SuiteRunSettings({
  projectId,
  suite,
  tests,
  canWrite,
}: {
  projectId: string;
  suite: Suite;
  tests: { id: string; name: string }[];
  canWrite: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string>();
  async function save(body: {
    ordered?: boolean;
    stopOnFailure?: boolean;
    loginTestId?: string | null;
  }) {
    setError(undefined);
    const res = await api.PATCH('/api/v1/suites/{suiteId}', {
      params: { path: { suiteId: suite.id } },
      body,
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('suites.settingsSaved'));
    await qc.invalidateQueries({ queryKey: ['suites', projectId] });
  }
  return (
    <section
      aria-labelledby="suite-run-settings"
      className="space-y-3 rounded-card border border-border bg-surface p-4 shadow-card"
    >
      <h3 id="suite-run-settings" className="text-sm font-medium">
        {t('suites.runSettings')}
      </h3>
      <ErrorNote>{error}</ErrorNote>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={suite.ordered}
          disabled={!canWrite}
          onChange={(e) => void save({ ordered: e.target.checked })}
        />
        <span>
          <span className="font-medium">{t('suites.ordered')}</span>
          <span className="block text-xs text-muted">{t('suites.orderedHint')}</span>
        </span>
      </label>
      {suite.ordered && (
        <label className="ml-6 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={suite.stopOnFailure}
            disabled={!canWrite}
            onChange={(e) => void save({ stopOnFailure: e.target.checked })}
          />
          <span>
            <span className="font-medium">{t('suites.stopOnFailure')}</span>
            <span className="block text-xs text-muted">{t('suites.stopOnFailureHint')}</span>
          </span>
        </label>
      )}
      <div className="space-y-1">
        <label htmlFor="suite-login-test" className="block text-sm font-medium">
          {t('suites.loginTest')}
        </label>
        <select
          id="suite-login-test"
          className="w-full max-w-md rounded-control border border-border bg-surface px-3 py-2 text-sm"
          value={suite.loginTestId ?? ''}
          disabled={!canWrite}
          onChange={(e) => void save({ loginTestId: e.target.value || null })}
        >
          <option value="">{t('suites.loginTestNone')}</option>
          {tests.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted">{t('suites.loginTestHint')}</p>
      </div>
    </section>
  );
}
