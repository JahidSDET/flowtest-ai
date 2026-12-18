'use client';
import { ApiWorkspace } from '@/components/api-workspace';
import { useProjectId } from '@/lib/library';

export default function ApiWorkspacePage() {
  return <ApiWorkspace projectId={useProjectId()} />;
}
