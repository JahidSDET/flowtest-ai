'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { DeleteSuiteButton } from '@/components/delete-suite';
import { ErrorNote } from '@/components/form';
import { AddExistingTests, SuiteTests, useSuiteTests } from '@/components/suite-tests';
import { SuiteRunSettings } from '@/components/suite-run-settings';
import { RenameSuite } from '@/components/rename-suite';
import { t } from '@/lib/i18n';
import { useProject, useProjectId, useSuites } from '@/lib/library';
import { useCan } from '@/lib/session';

/** Inside one suite: its test cases. */
export default function Page() {
  const projectId = useProjectId();
  const suiteId = String(useParams<{ suiteId: string }>().suiteId);
  const router = useRouter();
  const project = useProject(projectId).data;
  const suitesQ = useSuites(projectId);
  const canWrite = useCan('tests.write') && !project?.archived;
  const suite = suitesQ.data?.find((s) => s.id === suiteId);
  const unsorted = suiteId === 'none';
  const tests = useSuiteTests(projectId, suiteId);
  if (suitesQ.data && !suite && !unsorted) return <ErrorNote>{t('suites.missing')}</ErrorNote>;
  if (!suitesQ.data) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  const title = suite?.name ?? t('suites.unsorted');
  const base = `/projects/${projectId}`;
  return (
    <div className="space-y-4">
      <Link href={`${base}/suites`} className="text-sm underline">
        ← {t('suites.back')}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="break-words text-xl font-semibold">{title}</h2>
        <div className="flex flex-wrap gap-2">
          {canWrite && suite && <RenameSuite projectId={projectId} suite={suite} />}
          {canWrite && suite && (
            <DeleteSuiteButton
              projectId={projectId}
              suite={suite}
              onDeleted={() => router.push(`${base}/suites`)}
            />
          )}
        </div>
      </div>
      <h3 className="text-sm font-medium text-muted">
        {t('suites.cases')}
        {suite && ` (${suite.testCount})`}
      </h3>
      <div className="rounded-card border border-border bg-surface px-4 py-2 shadow-card">
        <SuiteTests projectId={projectId} suiteId={suiteId} />
      </div>
      {suite && (
        <SuiteRunSettings
          projectId={projectId}
          suite={suite}
          tests={tests.data ?? []}
          canWrite={canWrite}
        />
      )}
      {canWrite && (
        <div className="rounded-card border border-border bg-surface p-4 shadow-card">
          {suite && (
            <div>
              <AddExistingTests
                projectId={projectId}
                suiteId={suiteId}
                suiteNames={new Map((suitesQ.data ?? []).map((x) => [x.id, x.name]))}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
