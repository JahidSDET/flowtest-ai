import Link from 'next/link';
import { PlayCircle } from 'lucide-react';
import { buttonClass } from '@/components/form';
import { t } from '@/lib/i18n';

/** Opens the step-by-step replay of one pass. Shows nothing when the pass kept none. */
export function ReplayLink({
  projectId,
  runId,
  result,
  primary = false,
}: {
  projectId: string;
  runId: string;
  result: { id: string; replayId: string | null } | undefined;
  primary?: boolean;
}) {
  if (!result?.replayId) return null;
  return (
    <Link
      href={`/projects/${projectId}/runs/${runId}/replay?result=${result.id}`}
      className={buttonClass(primary ? 'primary' : 'secondary')}
    >
      <PlayCircle aria-hidden className="size-4" />
      {t('replay.open')}
    </Link>
  );
}
