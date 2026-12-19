'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, ErrorNote, Field } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** A Rename button that turns into a small form. Saving updates the suite in place. */
export function RenameSuite({
  projectId,
  suite,
}: {
  projectId: string;
  suite: { id: string; name: string };
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(suite.name);
  const [error, setError] = useState<string>();
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.PATCH('/api/v1/suites/{suiteId}', {
      params: { path: { suiteId: suite.id } },
      body: { name },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('suites.renamed'));
    setEditing(false);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
    ]);
  }
  if (!editing)
    return (
      <Button
        variant="secondary"
        aria-label={`${t('lib.renameSuite')}: ${suite.name}`}
        onClick={() => {
          setName(suite.name);
          setEditing(true);
        }}
      >
        {t('lib.renameSuite')}
      </Button>
    );
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-2">
      <ErrorNote>{error}</ErrorNote>
      <div className="min-w-48 flex-1">
        <Field
          label={t('suites.newName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          required
        />
      </div>
      <Button type="submit">{t('common.save')}</Button>
      <Button variant="secondary" type="button" onClick={() => setEditing(false)}>
        {t('common.cancel')}
      </Button>
    </form>
  );
}
