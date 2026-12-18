'use client';
import { ApiWorkspace } from '@/components/api-workspace';
import { useProjectId } from '@/lib/library';

export default function ApiWorkspacePage() {
  const projectId = useProjectId();
  return <ApiWorkspace projectId={projectId} />;
}
