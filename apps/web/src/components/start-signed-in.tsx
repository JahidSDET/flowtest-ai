'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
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
}: {
  projectId: string;
  testId: string;
  checked: boolean;
  signInTestId: string | null;
  isSignInTest: boolean;
  editable: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string>();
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
    </div>
  );
}
