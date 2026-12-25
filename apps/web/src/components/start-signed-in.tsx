'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { loginStepCount, type Step } from '@flowtest/test-format';
import { ErrorNote } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** One checkbox on a test: start already signed in, using the project's sign-in test. */
export function StartSignedIn({
  projectId,
  testId,
  checked,
  signInTestId,
  isSignInTest,
  editable,
  steps,
}: {
  projectId: string;
  testId: string;
  checked: boolean;
  signInTestId: string | null;
  isSignInTest: boolean;
  editable: boolean;
  /** The steps of this test as they are on screen now. */
  steps: Step[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string>();
  const wantsNote = checked && !isSignInTest && !!signInTestId;
  const signIn = useQuery({
    queryKey: ['test', signInTestId],
    enabled: wantsNote,
    queryFn: async () => {
      const res = await api.GET('/api/v1/tests/{testId}', {
        params: { path: { testId: signInTestId! } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
  });
  const signInSteps = signIn.data?.definition.steps as Step[] | undefined;
  const skipped = signInSteps ? loginStepCount(steps, signInSteps) : undefined;
  // A guess: a step that mentions a password probably signs in. Used only to word the warning.
  const looksLikeLogin =
    skipped === 0 && steps.slice(0, 8).some((s) => /password/i.test(JSON.stringify(s)));
  async function change(startSignedIn: boolean) {
    setError(undefined);
    const res = await api.PATCH('/api/v1/tests/{testId}', {
      params: { path: { testId } },
      body: { startSignedIn },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t(startSignedIn ? 'signin.on' : 'signin.off'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['test', testId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
    ]);
  }
  return (
    <div className="mb-4 space-y-1">
      <ErrorNote>{error}</ErrorNote>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          disabled={!editable || isSignInTest}
          onChange={(e) => void change(e.target.checked)}
        />
        <span>
          <span className="font-medium">{t('signin.checkbox')}</span>
          <span className="block text-xs text-muted">
            {isSignInTest
              ? t('signin.isSignInTest')
              : checked && !signInTestId
                ? t('signin.needsSetup')
                : t('signin.hint')}{' '}
            {(!signInTestId || checked) && (
              <Link href={`/projects/${projectId}/settings`} className="underline">
                {t('signin.settingsLink')}
              </Link>
            )}
          </span>
        </span>
      </label>
      {wantsNote && skipped !== undefined && (
        <p
          role="status"
          className={`ml-6 text-xs ${looksLikeLogin ? 'rounded-md border border-warn bg-warn-soft px-3 py-2' : 'text-muted'}`}
        >
          {skipped > 0
            ? t(skipped === 1 ? 'signin.skipsOne' : 'signin.skipsMany', { n: String(skipped) })
            : t(looksLikeLogin ? 'signin.ownLogin' : 'signin.skipsNone')}
        </p>
      )}
    </div>
  );
}
