import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Whether AI help can be used in a project right now, and the reason when it cannot. */
export function useAiStatus(projectId: string) {
  return useQuery({
    queryKey: ['ai-status', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/ai/status', {
          params: { path: { projectId } },
        })
      ).data,
  });
}
