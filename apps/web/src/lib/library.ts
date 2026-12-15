'use client';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const useProjectId = () => useParams<{ projectId: string }>().projectId;

export function useProject(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}', {
        params: { path: { projectId } },
      });
      if (!res.data) throw new Error('project failed');
      return res.data;
    },
    retry: false,
  });
}

export function useSuites(projectId: string) {
  return useQuery({
    queryKey: ['suites', projectId],
    queryFn: async () =>
      (await api.GET('/api/v1/projects/{projectId}/suites', { params: { path: { projectId } } }))
        .data?.items ?? [],
  });
}

export function useTags(projectId: string) {
  return useQuery({
    queryKey: ['tags', projectId],
    queryFn: async () =>
      (await api.GET('/api/v1/projects/{projectId}/tags', { params: { path: { projectId } } })).data
        ?.items ?? [],
  });
}

export type SuiteItem = NonNullable<ReturnType<typeof useSuites>['data']>[number];

/** Indented list of suites for a <select>: "Checkout", "  Payments"… */
export function suiteOptions(suites: SuiteItem[]): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const s of suites.filter((x) => x.parentId === parentId)) {
      out.push({ id: s.id, label: `${'— '.repeat(depth)}${s.name}` });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
