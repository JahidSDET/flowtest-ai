'use client';
import { ApiTestingGate } from '@/components/api-testing-gate';
import { ApiWorkspace } from '@/components/api-workspace';
import { useProjectId } from '@/lib/library';

export default function ApiWorkspacePage() {
  const projectId = useProjectId();
  return (
    <ApiTestingGate>
      <ApiWorkspace projectId={projectId} />
    </ApiTestingGate>
  );
}
