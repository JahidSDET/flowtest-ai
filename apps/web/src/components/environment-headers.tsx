'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

type Row = {
  id?: string;
  name: string;
  action: 'set' | 'remove';
  value: string;
  /** A secret value that is already saved and has not been retyped. */
  keepSecret: boolean;
  isSecret: boolean;
  enabled: boolean;
  appliesTo: 'site' | 'all';
};

const empty = (): Row => ({
  name: '',
  action: 'set',
  value: '',
  keepSecret: false,
  isSecret: false,
  enabled: true,
  appliesTo: 'site',
});
const selectClass = 'rounded-control border border-border bg-surface px-2 py-2 text-sm';
const inputClass =
  'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted';

/** Request headers an environment adds, changes or removes on every request of a run (like ModHeader). */
export function EnvironmentHeaders({
  environmentId,
  canManage,
}: {
  environmentId: string;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const key = ['environment-headers', environmentId];
  const saved = useQuery({
    queryKey: key,
    queryFn: async () =>
      (
        await api.GET('/api/v1/environments/{environmentId}/headers', {
          params: { path: { environmentId } },
        })
      ).data?.items ?? [],
  });
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!saved.data) return;
    setRows(
      saved.data.map((h) => ({
        id: h.id,
        name: h.name,
        action: h.action,
        value: h.value ?? '',
        keepSecret: h.isSecret && h.hasValue,
        isSecret: h.isSecret,
        enabled: h.enabled,
        appliesTo: h.appliesTo,
      })),
    );
  }, [saved.data]);

  const change = (i: number, patch: Partial<Row>) => {
    setDone(false);
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };

  async function save() {
    setError(undefined);
    setDone(false);
    const res = await api.PUT('/api/v1/environments/{environmentId}/headers', {
      params: { path: { environmentId } },
      body: {
        headers: rows.map((r) => ({
          ...(r.id ? { id: r.id } : {}),
          name: r.name,
          action: r.action,
          // A saved secret that was not retyped is sent without a value, so the server keeps it.
          ...(r.action === 'set' && !(r.isSecret && r.keepSecret && r.value === '')
            ? { value: r.value }
            : {}),
          isSecret: r.action === 'set' && r.isSecret,
          enabled: r.enabled,
          appliesTo: r.appliesTo,
        })),
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    setDone(true);
    await qc.invalidateQueries({ queryKey: key });
  }

  return (
    <div className="mt-3 space-y-3 rounded-control border border-border p-3">
      <div>
        <h3 className="text-sm font-semibold">{t('hdr.title')}</h3>
        <p className="text-xs text-muted">{t('hdr.intro')}</p>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {rows.length === 0 && <p className="text-sm text-muted">{t('hdr.empty')}</p>}
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={r.id ?? `new-${String(i)}`} className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              aria-label={t('hdr.enabled')}
              checked={r.enabled}
              disabled={!canManage}
              onChange={(e) => change(i, { enabled: e.target.checked })}
            />
            <select
              aria-label={t('hdr.action')}
              className={selectClass}
              value={r.action}
              disabled={!canManage}
              onChange={(e) => change(i, { action: e.target.value as Row['action'] })}
            >
              <option value="set">{t('hdr.set')}</option>
              <option value="remove">{t('hdr.remove')}</option>
            </select>
            <input
              aria-label={t('hdr.name')}
              className={`${inputClass} !w-48`}
              placeholder={t('hdr.namePlaceholder')}
              value={r.name}
              disabled={!canManage}
              onChange={(e) => change(i, { name: e.target.value })}
            />
            {r.action === 'set' && (
              <input
                aria-label={t('hdr.value')}
                className={`${inputClass} !w-64 flex-1`}
                type={r.isSecret ? 'password' : 'text'}
                autoComplete="off"
                placeholder={
                  r.isSecret && r.keepSecret ? t('hdr.secretKeep') : t('hdr.valuePlaceholder')
                }
                value={r.value}
                disabled={!canManage}
                onChange={(e) => change(i, { value: e.target.value })}
              />
            )}
            {r.action === 'set' && (
              <label className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={r.isSecret}
                  disabled={!canManage}
                  onChange={(e) => change(i, { isSecret: e.target.checked, keepSecret: false })}
                />
                {t('hdr.secret')}
              </label>
            )}
            <select
              aria-label={t('hdr.appliesTo')}
              className={selectClass}
              value={r.appliesTo}
              disabled={!canManage}
              onChange={(e) => change(i, { appliesTo: e.target.value as Row['appliesTo'] })}
            >
              <option value="site">{t('hdr.siteOnly')}</option>
              <option value="all">{t('hdr.allSites')}</option>
            </select>
            {canManage && (
              <Button
                variant="ghostDanger"
                aria-label={t('hdr.delete')}
                onClick={() => {
                  setDone(false);
                  setRows((all) => all.filter((_, j) => j !== i));
                }}
              >
                {t('common.delete')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setRows((all) => [...all, empty()])}>
            {t('hdr.add')}
          </Button>
          <Button onClick={() => void save()}>{t('hdr.save')}</Button>
          {done && (
            <span role="status" className="text-sm text-muted">
              {t('hdr.saved')}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
