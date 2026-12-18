'use client';
import type { Step } from '@flowtest/test-format';
import { t } from '@/lib/i18n';
import { useApiTests } from '@/lib/library';

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';

/** Chooses the API test that a "Run an API test first" step runs. */
export function ApiTestPicker({
  step,
  set,
  disabled,
}: {
  step: Extract<Step, { type: 'callApiTest' }>;
  set: (patch: object) => void;
  disabled?: boolean | undefined;
}) {
  const apiTests = useApiTests();
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">
        {t('step.apiTest')}
        <select
          className={selectClass}
          value={step.testId}
          disabled={disabled}
          onChange={(e) =>
            set({
              testId: e.target.value,
              testName: apiTests.data?.find((x) => x.id === e.target.value)?.name,
            })
          }
        >
          <option value="">{t('step.pickApiTest')}</option>
          {(apiTests.data ?? []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.projectName} / {x.suiteName ? `${x.suiteName} / ` : ''}
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted">{t('step.apiTestHelp')}</p>
      {apiTests.data?.length === 0 && <p className="text-xs text-muted">{t('step.noApiTests')}</p>}
      {step.testId && apiTests.data && !apiTests.data.some((x) => x.id === step.testId) && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {t('step.apiTestMissing')}
        </p>
      )}
    </div>
  );
}
