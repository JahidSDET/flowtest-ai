'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WIDGET_SIZES, type DashboardLayout, type WidgetData } from '@flowtest/contracts';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { API_TESTING_ENABLED } from '@/lib/features';
import { useEnvironments } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Placement = DashboardLayout['widgets'][number];
type Filters = { projectId: string; environmentId: string; days: number };
const selectClass = 'rounded-md border border-border bg-surface px-2 py-1 text-sm';
const span = { s: 'lg:col-span-1', m: 'lg:col-span-2', l: 'lg:col-span-4' } as const;

function Trend({ data }: { data: Extract<WidgetData, { kind: 'trend' }> }) {
  if (data.points.length === 0) return <p className="text-sm text-muted">{t('widget.noData')}</p>;
  const w = 300;
  const h = 100;
  const max = data.unit === 'percent' ? 100 : Math.max(1, ...data.points.map((p) => p.value));
  const x = (i: number) => (data.points.length === 1 ? w / 2 : (i / (data.points.length - 1)) * w);
  const y = (v: number) => h - (v / max) * h;
  const last = data.points[data.points.length - 1]!;
  return (
    <div>
      <p className="text-2xl font-semibold">
        {last.value}
        {data.unit === 'percent' ? '%' : ''}
        <span className="ml-2 text-xs font-normal text-muted">
          {t('widget.latest', { day: last.label, n: String(last.total) })}
        </span>
      </p>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="mt-2 h-24 w-full"
        role="img"
        aria-label={t('widget.trendLabel')}
      >
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-primary"
          points={data.points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}
        />
        {data.points.map((p, i) => (
          <circle
            key={p.label}
            cx={x(i)}
            cy={y(p.value)}
            r="3"
            className="fill-current text-primary"
          >
            <title>{`${p.label}: ${p.value}${data.unit === 'percent' ? '%' : ''} (${p.total})`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

function Data({ data }: { data: WidgetData }) {
  if (data.kind === 'trend') return <Trend data={data} />;
  if (data.kind === 'stat')
    return (
      <div>
        <p className="text-2xl font-semibold">{data.value}</p>
        <p className="text-xs text-muted">{data.caption}</p>
      </div>
    );
  if (data.rows.length === 0) return <p className="text-sm text-muted">{data.empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted">
          <tr>
            {data.columns.map((c) => (
              <th key={c} className="pr-3 pb-1 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              {r.map((cell, j) => (
                <td key={j} className="py-1 pr-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Widget({ id, title, filters }: { id: string; title: string; filters: Filters }) {
  const q = useQuery({
    queryKey: ['widget', id, filters],
    queryFn: async () => {
      const res = await api.GET('/api/v1/dashboard/widgets/{widgetId}', {
        params: {
          path: { widgetId: id },
          query: {
            days: filters.days,
            ...(filters.projectId && { projectId: filters.projectId }),
            ...(filters.environmentId && { environmentId: filters.environmentId }),
          },
        },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
  });
  return (
    <>
      <h3 className="mb-2 font-medium">{title}</h3>
      {q.isError && <ErrorNote>{(q.error as Error).message}</ErrorNote>}
      {!q.data && !q.isError && <LoadingSkeleton label={t('common.loading')} rows={2} />}
      {q.data && <Data data={q.data} />}
    </>
  );
}

/** The customizable part of the dashboard: widgets chosen per person, with an organization default. */
export function DashboardWidgets({ projects }: { projects: { id: string; name: string }[] }) {
  const qc = useQueryClient();
  const isAdmin = useCan('org.settings');
  const layout = useQuery({
    queryKey: ['dashboard-layout'],
    queryFn: async () => (await api.GET('/api/v1/dashboard/layout')).data,
  });
  const [filters, setFilters] = useState<Filters>({ projectId: '', environmentId: '', days: 30 });
  const envs = useEnvironments(filters.projectId).data ?? [];
  const [edit, setEdit] = useState<Placement[]>();
  const [error, setError] = useState<string>();
  const l = layout.data;
  if (!l) return null;
  const apiWidget = (id: string) => !API_TESTING_ENABLED && id === 'passRateByType';
  const titles = new Map(l.available.map((a) => [a.id, a.title]));
  const shown = edit ?? l.widgets;
  const move = (i: number, to: number) => {
    if (!edit || to < 0 || to >= edit.length) return;
    const n = [...edit];
    const [m] = n.splice(i, 1);
    n.splice(to, 0, m!);
    setEdit(n);
  };
  async function save(asDefault: boolean) {
    if (!edit) return;
    setError(undefined);
    const res = asDefault
      ? await api.PUT('/api/v1/dashboard/layout/default', { body: { widgets: edit } })
      : await api.PUT('/api/v1/dashboard/layout', { body: { widgets: edit } });
    if (!res.data) return setError(errorMessage(res.error));
    qc.setQueryData(['dashboard-layout'], res.data);
    setEdit(undefined);
  }
  async function reset() {
    const res = await api.DELETE('/api/v1/dashboard/layout');
    if (res.data) qc.setQueryData(['dashboard-layout'], res.data);
    setEdit(undefined);
  }
  const addable = l.available.filter((a) => !apiWidget(a.id) && !shown.some((w) => w.id === a.id));

  return (
    <section aria-labelledby="dash-widgets" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="dash-widgets" className="font-medium">
          {t('widget.title')}
        </h2>
        <span className="text-xs text-muted">{t(`widget.source.${l.source}` as MessageKey)}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            aria-label={t('widget.project')}
            className={selectClass}
            value={filters.projectId}
            onChange={(e) =>
              setFilters({ ...filters, projectId: e.target.value, environmentId: '' })
            }
          >
            <option value="">{t('widget.allProjects')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {filters.projectId && (
            <select
              aria-label={t('widget.environment')}
              className={selectClass}
              value={filters.environmentId}
              onChange={(e) => setFilters({ ...filters, environmentId: e.target.value })}
            >
              <option value="">{t('widget.allEnvironments')}</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label={t('widget.days')}
            className={selectClass}
            value={filters.days}
            onChange={(e) => setFilters({ ...filters, days: Number(e.target.value) })}
          >
            {[7, 14, 30, 90].map((d) => (
              <option key={d} value={d}>
                {t('widget.lastDays', { n: String(d) })}
              </option>
            ))}
          </select>
          {!edit && (
            <Button variant="plain" onClick={() => setEdit(l.widgets)}>
              {t('widget.customize')}
            </Button>
          )}
        </div>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {edit && (
        <Card className="space-y-2">
          <p className="text-sm text-muted">{t('widget.editHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {addable.length > 0 && (
              <select
                aria-label={t('widget.add')}
                className={selectClass}
                value=""
                onChange={(e) =>
                  e.target.value &&
                  setEdit([...edit, { id: e.target.value as Placement['id'], size: 'm' }])
                }
              >
                <option value="">{t('widget.add')}</option>
                {addable.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            )}
            <Button onClick={() => save(false)}>{t('widget.save')}</Button>
            {isAdmin && (
              <Button variant="plain" onClick={() => save(true)}>
                {t('widget.saveDefault')}
              </Button>
            )}
            <Button variant="plain" onClick={reset}>
              {t('widget.reset')}
            </Button>
            <Button variant="plain" onClick={() => setEdit(undefined)}>
              {t('widget.cancel')}
            </Button>
          </div>
        </Card>
      )}
      <div className="grid gap-3 lg:grid-cols-4">
        {shown.map((w, i) =>
          apiWidget(w.id) ? null : (
            <Card key={w.id} className={`${span[w.size]} min-w-0`}>
              {edit && (
                <div className="mb-2 flex flex-wrap items-center gap-1 text-xs">
                  <Button
                    variant="plain"
                    aria-label={t('widget.moveUp')}
                    disabled={i === 0}
                    onClick={() => move(i, i - 1)}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="plain"
                    aria-label={t('widget.moveDown')}
                    disabled={i === edit.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    ↓
                  </Button>
                  <select
                    aria-label={t('widget.size')}
                    className={selectClass}
                    value={w.size}
                    onChange={(e) =>
                      setEdit(
                        edit.map((x) =>
                          x.id === w.id ? { ...x, size: e.target.value as Placement['size'] } : x,
                        ),
                      )
                    }
                  >
                    {WIDGET_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {t(`widget.size.${s}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="plain"
                    onClick={() => setEdit(edit.filter((x) => x.id !== w.id))}
                  >
                    {t('widget.remove')}
                  </Button>
                </div>
              )}
              <Widget id={w.id} title={titles.get(w.id) ?? w.id} filters={filters} />
            </Card>
          ),
        )}
      </div>
      {shown.length === 0 && <p className="text-sm text-muted">{t('widget.none')}</p>}
    </section>
  );
}
