'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import type { paths } from '@flowtest/api-client';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

type Plan =
  paths['/api/v1/projects/{projectId}/organize/preview']['post']['responses'][200]['content']['application/json'];
type Result =
  paths['/api/v1/projects/{projectId}/organize/apply']['post']['responses'][200]['content']['application/json'];

const input = 'w-full rounded-control border border-border bg-surface px-2 py-1 text-sm';

/**
 * "Organize my tests" in three steps: check (dry run, writes nothing), review (rename pages and elements, decide
 * near-duplicates), confirm and apply. Every run can be undone from the history below.
 */
export function OrganizeWizard({
  projectId,
  onWideChange,
}: {
  projectId: string;
  /** Tells the page when the review needs the full width (a preview is showing). */
  onWideChange?: (wide: boolean) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [plan, setPlan] = useState<Plan>();
  const [result, setResult] = useState<Result>();
  const [pageNames, setPageNames] = useState<Record<string, string>>({});
  const [elementNames, setElementNames] = useState<Record<string, string>>({});
  const [merges, setMerges] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [undoing, setUndoing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [showAllRuns, setShowAllRuns] = useState(false);
  useEffect(() => {
    onWideChange?.(!!plan);
  }, [plan, onWideChange]);

  const runs = useQuery({
    queryKey: ['organize-runs', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/organize/runs', {
          params: { path: { projectId } },
        })
      ).data?.items ?? [],
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['organize-runs', projectId] });
    await qc.invalidateQueries({ queryKey: ['pages', projectId] });
    await qc.invalidateQueries({ queryKey: ['elements', projectId] });
  };

  async function check() {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/organize/preview', {
      params: { path: { projectId } },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setPlan(res.data);
    setPageNames({});
    setElementNames({});
    setMerges(new Set());
  }

  async function apply() {
    if (!plan) return;
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/organize/apply', {
      params: { path: { projectId } },
      body: {
        confirm: true,
        basis: plan.tests.map((x) => ({ testId: x.testId, version: x.version })),
        pageNames,
        elementNames,
        merges: [...merges].map((i) => plan.nearDuplicates[i]!.keys),
      },
    });
    setBusy(false);
    setConfirming(false);
    if (!res.data) return setError(errorMessage(res.error));
    setResult(res.data);
    setPlan(undefined);
    await refresh();
  }

  async function undo() {
    if (!undoing) return;
    setBusy(true);
    const res = await api.POST('/api/v1/organize-runs/{runId}/undo', {
      params: { path: { runId: undoing } },
    });
    setBusy(false);
    setUndoing(undefined);
    if (!res.data) return toast.error(errorMessage(res.error));
    toast.success(t('org.undoDone', { n: String(res.data.changedTests) }));
    setResult(res.data);
    await refresh();
  }

  const pageName = (key: string) =>
    pageNames[key] ?? plan?.pages.find((p) => p.key === key)?.name ?? key;
  const elementName = (key: string) =>
    elementNames[key] ?? plan?.elements.find((e) => e.key === key)?.name ?? key;

  return (
    <Card>
      <div className={!plan ? 'xl:grid xl:grid-cols-2 xl:gap-8' : ''}>
        <div>
          <h3 className="mb-1 font-medium">{t('org.title')}</h3>
          <p className="mb-3 max-w-3xl text-sm text-muted">{t('org.intro')}</p>
          <ErrorNote>{error}</ErrorNote>
          {!plan && (
            <Button onClick={check} disabled={busy}>
              {busy ? t('org.checking') : t('org.start')}
            </Button>
          )}

          {result && (
            <div role="status" className="mt-3 space-y-1 text-sm">
              {result.createdElements > 0 || result.runId ? (
                <p>
                  {t('org.done', {
                    n: String(result.changedTests),
                    pages: String(result.createdPages),
                    elements: String(result.createdElements),
                  })}
                </p>
              ) : null}
              {result.keptEdits.map((k) => (
                <p key={k.testId}>{t('org.kept', { name: k.name, n: String(k.steps) })}</p>
              ))}
              {result.skipped.map((s) => (
                <p key={s.testId} className="text-muted">
                  {t('org.skipped', { name: s.name, reason: s.reason })}
                </p>
              ))}
            </div>
          )}
        </div>

        {plan && plan.tests.length === 0 && (
          <div className="space-y-2">
            <p className="text-sm">{t('org.nothing')}</p>
            <Button variant="secondary" onClick={() => setPlan(undefined)}>
              {t('org.cancel')}
            </Button>
          </div>
        )}

        {plan && plan.tests.length > 0 && (
          <div className="space-y-4">
            <p className="text-sm">
              {t('org.summary', {
                targets: String(plan.summary.targets),
                tests: String(plan.tests.length),
                elements: String(plan.elements.length),
                pages: String(plan.pages.length),
                newElements: String(plan.summary.newElements),
                reused: String(plan.summary.reusedElements),
              })}
            </p>
            {plan.summary.alreadyLinked > 0 && (
              <p className="text-xs text-muted">
                {t('org.alreadyLinked', { n: String(plan.summary.alreadyLinked) })}
              </p>
            )}

            {plan.pages.map((p) => (
              <section key={p.key} className="space-y-2 rounded-card border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {p.existingId ? (
                    <span className="font-medium">{p.name}</span>
                  ) : (
                    <label className="flex items-center gap-2 text-sm">
                      <span className="sr-only">{t('org.nameLabel')}</span>
                      <input
                        className={input}
                        value={pageName(p.key)}
                        onChange={(e) => setPageNames({ ...pageNames, [p.key]: e.target.value })}
                      />
                    </label>
                  )}
                  {p.urlPattern && <code className="text-xs text-muted">{p.urlPattern}</code>}
                  <StatusBadge tone={p.existingId ? 'neutral' : 'info'} icon={null}>
                    {p.existingId ? t('org.existing') : t('org.newPage')}
                  </StatusBadge>
                </div>
                <ul className="space-y-1">
                  {plan.elements
                    .filter((e) => e.pageKey === p.key)
                    .map((e) => (
                      <li key={e.key} className="flex flex-wrap items-center gap-2 text-sm">
                        {e.existingId ? (
                          <span className="font-medium">{e.name}</span>
                        ) : (
                          <label className="min-w-48">
                            <span className="sr-only">{t('org.nameLabel')}</span>
                            <input
                              className={input}
                              value={elementName(e.key)}
                              onChange={(ev) =>
                                setElementNames({ ...elementNames, [e.key]: ev.target.value })
                              }
                            />
                          </label>
                        )}
                        <span className="text-muted">{e.found}</span>
                        <span className="text-xs text-muted">
                          {t('org.uses', { uses: String(e.uses), tests: String(e.tests) })}
                        </span>
                        {e.existingId && (
                          <StatusBadge tone="neutral" icon={null}>
                            {t('org.existing')}
                          </StatusBadge>
                        )}
                      </li>
                    ))}
                </ul>
              </section>
            ))}

            {plan.nearDuplicates.length > 0 && (
              <section className="space-y-2">
                <h4 className="font-medium">{t('org.near')}</h4>
                <p className="text-xs text-muted">{t('org.nearHint')}</p>
                {plan.nearDuplicates.map((d, i) => (
                  <label
                    key={d.keys.join('|')}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={merges.has(i)}
                      onChange={() => {
                        const next = new Set(merges);
                        if (next.has(i)) next.delete(i);
                        else next.add(i);
                        setMerges(next);
                      }}
                    />
                    <span>{t('org.merge')}:</span>
                    <span>{d.keys.map(elementName).join(', ')}</span>
                    <span className="text-xs text-muted">({pageName(d.pageKey)})</span>
                  </label>
                ))}
              </section>
            )}

            <section>
              <h4 className="mb-1 font-medium">{t('org.testsList')}</h4>
              <ul className="max-h-48 space-y-0.5 overflow-y-auto text-sm">
                {plan.tests.map((x) => (
                  <li key={x.testId}>
                    {x.name}{' '}
                    <span className="text-xs text-muted">
                      {t('org.links', { n: String(x.links) })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setConfirming(true)} disabled={busy}>
                {t('org.apply', { n: String(plan.tests.length) })}
              </Button>
              <Button variant="secondary" onClick={() => setPlan(undefined)} disabled={busy}>
                {t('org.cancel')}
              </Button>
            </div>
          </div>
        )}

        {(runs.data?.length ?? 0) > 0 && (
          <section className="mt-4 space-y-1 xl:mt-0">
            <h4 className="font-medium">{showAllRuns ? t('org.history') : t('org.latestRun')}</h4>
            <ul className="space-y-1 text-sm">
              {(showAllRuns ? runs.data! : runs.data!.slice(0, 1)).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {t('org.runLine', {
                      date: new Date(r.createdAt).toLocaleString(),
                      who: r.byName ?? '',
                      tests: String(r.tests),
                      elements: String(r.createdElements),
                    })}
                  </span>
                  {r.undoneAt ? (
                    <StatusBadge tone="neutral" icon={null}>
                      {t('org.undone')}
                    </StatusBadge>
                  ) : (
                    <Button variant="secondary" onClick={() => setUndoing(r.id)} disabled={busy}>
                      {t('org.undo')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {runs.data!.length > 1 && (
              <button
                type="button"
                className="text-xs font-medium underline"
                onClick={() => setShowAllRuns(!showAllRuns)}
              >
                {showAllRuns
                  ? t('org.hideOlder')
                  : t('org.showOlder', { n: String(runs.data!.length - 1) })}
              </button>
            )}
          </section>
        )}
      </div>

      <ConfirmationDialog
        open={confirming}
        title={t('org.confirmTitle', { n: String(plan?.tests.length ?? 0) })}
        confirmLabel={t('org.apply', { n: String(plan?.tests.length ?? 0) })}
        busy={busy}
        onConfirm={apply}
        onCancel={() => setConfirming(false)}
      >
        <p className="text-sm">{t('org.confirmBody')}</p>
      </ConfirmationDialog>
      <ConfirmationDialog
        open={Boolean(undoing)}
        title={t('org.undoTitle')}
        confirmLabel={t('org.undo')}
        danger
        busy={busy}
        onConfirm={undo}
        onCancel={() => setUndoing(undefined)}
      >
        <p className="text-sm">{t('org.undoBody')}</p>
      </ConfirmationDialog>
    </Card>
  );
}
