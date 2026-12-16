'use client';
import { LiveRecorder } from '@/components/live-recorder';
import { useProjectId } from '@/lib/library';

export default function Page() {
  return <LiveRecorder projectId={useProjectId()} />;
}
