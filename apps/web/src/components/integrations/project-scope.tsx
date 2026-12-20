'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { ProjectIdContext } from '@/lib/library';

const KEY = 'ft-last-project';

/**
 * Integrations is a whole-install menu item, but alerts, Git and pipelines belong to one project.
 * This asks which project, remembers the answer, and gives the panels inside it that project.
 */
export function ProjectScope({ children }: { children: ReactNode }) {
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.GET('/api/v1/dashboard')).data,
  });
  const projects = q.data?.projects ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(localStorage.getItem(KEY)), []);
  const current = projects.find((p) => p.id === chosen) ?? projects[0];
  if (!q.data) return null;
  if (!current) return <p className="text-sm text-muted">{t('int.noProjects')}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          {t('int.projectLabel')}
          <select
            className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
            value={current.id}
            onChange={(e) => {
              localStorage.setItem(KEY, e.target.value);
              setChosen(e.target.value);
            }}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <span className="text-xs text-muted">{t('int.projectNote')}</span>
      </div>
      <ProjectIdContext.Provider value={current.id} key={current.id}>
        {children}
      </ProjectIdContext.Provider>
    </div>
  );
}
