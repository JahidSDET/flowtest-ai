'use client';
import { useState } from 'react';
import type { LookAtPageResult } from '@flowtest/contracts';
import type { Target } from '@flowtest/test-format';
import { Button, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

export type Picked = { target: Target; text: string };

/**
 * "Pick on page": opens the page in a private browser on the worker (look only, no sign-in), lists what is on it
 * with ready locators, and hands the chosen element back with its text so a check can be filled in at once.
 */
export function PagePicker({
  projectId,
  startUrl,
  onPick,
}: {
  projectId: string;
  /** The address of the page this step works on, usually the last "Go to" step. */
  startUrl: string;
  onPick: (p: Picked) => void;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(startUrl);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [page, setPage] = useState<LookAtPageResult>();

  async function look() {
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/page-looks', {
      params: { path: { projectId } },
      body: { url: url.trim() || '/', viewport: 'laptop' },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setPage(res.data);
  }

  if (!open)
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
          if (!page) void look();
        }}
      >
        {t('pick.open')}
      </Button>
    );
  const q = filter.trim().toLowerCase();
  const shown = (page?.elements ?? []).filter(
    (e) => !q || `${e.kind} ${e.name}`.toLowerCase().includes(q),
  );
  return (
    <div className="space-y-2 rounded-md border border-border bg-soft p-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field
            label={t('pick.address')}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            hint={t('pick.hint')}
          />
        </div>
        <Button variant="secondary" onClick={look} disabled={busy}>
          {busy ? t('pick.looking') : t('pick.look')}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {t('pick.close')}
        </Button>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {page && (
        <>
          <Field
            label={t('pick.filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {shown.length === 0 && <p className="text-muted">{t('pick.none')}</p>}
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {shown.map((e, i) => (
              <li key={`${e.kind}-${e.name}-${i}`}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-control border border-border bg-surface px-2 py-1 text-left hover:border-primary"
                  onClick={() => {
                    onPick({
                      target: {
                        description: e.name || e.kind,
                        locators: e.locators as Target['locators'],
                      },
                      text: e.name,
                    });
                    setOpen(false);
                  }}
                >
                  <span className="rounded-full border border-border px-2 text-xs">{e.kind}</span>
                  <span className="min-w-0 flex-1 truncate">{e.name || t('pick.noName')}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
