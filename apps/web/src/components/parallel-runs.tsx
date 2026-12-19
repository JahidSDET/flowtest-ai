'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Lets an Admin choose how many tests run at the same time, without editing server files. */
export function ParallelRuns() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['run-settings'],
    queryFn: async () => (await api.GET('/api/v1/admin/run-settings')).data,
  });
  const [value, setValue] = useState<string>();
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const d = q.data;
  if (!d) return null;
  const shown = value ?? String(d.parallelRuns ?? d.defaultParallelRuns);

  async function save(e: FormEvent, useDefault = false) {
    e.preventDefault();
    setError(undefined);
    setNote(undefined);
    const n = Number(shown);
    if (!useDefault && (!Number.isInteger(n) || n < 1 || n > 16))
      return setError(t('parallel.invalid'));
    const res = await api.PUT('/api/v1/admin/run-settings', {
      body: { parallelRuns: useDefault ? null : n },
    });
    if (res.error) return setError(errorMessage(res.error));
    setValue(undefined);
    setNote(t('settings.saved'));
    await qc.invalidateQueries({ queryKey: ['run-settings'] });
  }

  return (
    <Card>
      <h2 className="mb-1 font-medium">{t('parallel.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('parallel.help')}</p>
      <form onSubmit={save} className="space-y-3">
        <Field
          label={t('parallel.label')}
          type="number"
          min={1}
          max={16}
          value={shown}
          onChange={(e) => setValue(e.target.value)}
          hint={t('parallel.hint', { n: String(d.defaultParallelRuns) })}
        />
        <ErrorNote>{error}</ErrorNote>
        {note && (
          <p role="status" className="text-sm text-good">
            {note}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit">{t('common.save')}</Button>
          {d.parallelRuns !== null && (
            <Button type="button" variant="secondary" onClick={(e) => void save(e, true)}>
              {t('parallel.useDefault')}
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
