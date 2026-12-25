'use client';
import { createContext, useContext } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Lets a screen outside /projects/<id> (the Integrations pages) say which project its panels work on. */
export const ProjectIdContext = createContext<string | null>(null);

export const useProjectId = () => {
  const fromPath = useParams<{ projectId?: string }>().projectId;
  const fromContext = useContext(ProjectIdContext);
  return fromPath ?? fromContext ?? '';
};

export function useProject(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId],
    enabled: !!projectId,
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

/** The browsers tests can run in, and which of them this install has. */
export function useRunBrowsers() {
  return useQuery({
    queryKey: ['run-browsers'],
    staleTime: 60_000,
    queryFn: async () => (await api.GET('/api/v1/run-browsers')).data?.items ?? [],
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

type SuiteItem = NonNullable<ReturnType<typeof useSuites>['data']>[number];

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

export function useStepGroups(
  projectId: string,
  archived: 'exclude' | 'include' | 'only' = 'include',
) {
  return useQuery({
    queryKey: ['step-groups', projectId, archived],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/step-groups', {
          params: { path: { projectId }, query: { archived } },
        })
      ).data?.items ?? [],
  });
}

export function useDataTables(projectId: string) {
  return useQuery({
    queryKey: ['data-tables', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/data-tables', {
          params: { path: { projectId } },
        })
      ).data?.items ?? [],
  });
}

export function useEnvironments(projectId: string) {
  return useQuery({
    queryKey: ['environments', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/environments', {
          params: { path: { projectId } },
        })
      ).data?.items ?? [],
  });
}

/** Names of the project's variables (never their values), for the "not defined anywhere" warning. */
export function useVariableKeys(projectId: string) {
  const envs = useEnvironments(projectId).data ?? [];
  const q = useQuery({
    queryKey: ['variable-keys', projectId],
    queryFn: async () => {
      const items =
        (
          await api.GET('/api/v1/projects/{projectId}/variables', {
            params: { path: { projectId }, query: {} },
          })
        ).data?.items ?? [];
      return [...new Set(items.map((v) => v.key))];
    },
  });
  // An environment's saved login is read as {{username}} and {{password}} when a test runs.
  const login = [
    ...(envs.some((e) => e.username) ? ['username'] : []),
    ...(envs.some((e) => e.hasPassword) ? ['password'] : []),
  ];
  return { ...q, data: q.data ? [...new Set([...q.data, ...login])] : q.data };
}

/** Elements of every page in a project, for the step editor's picker and "used by" counts. */
export function useElements(
  projectId: string | undefined,
  archived: 'exclude' | 'include' = 'exclude',
) {
  return useQuery({
    queryKey: ['elements', projectId, archived],
    enabled: !!projectId,
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/elements', {
          params: { path: { projectId: projectId! }, query: { archived } },
        })
      ).data?.items ?? [],
  });
}

/** Active tests of every API project in the workspace, for a step that runs an API test first. */
export function useApiTests(enabled = true) {
  return useQuery({
    queryKey: ['api-tests'],
    enabled,
    queryFn: async () => (await api.GET('/api/v1/api-tests')).data?.items ?? [],
  });
}

/** Custom steps and checks of a project. The step editor lists the published ones. */
export function useCustomItems(
  projectId: string | undefined,
  archived: 'exclude' | 'include' = 'exclude',
) {
  return useQuery({
    queryKey: ['custom-items', projectId, archived],
    enabled: !!projectId,
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/custom-items', {
          params: { path: { projectId: projectId! }, query: { archived } },
        })
      ).data?.items ?? [],
  });
}
