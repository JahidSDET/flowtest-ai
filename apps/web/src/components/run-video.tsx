'use client';

import { useRef } from 'react';
import { t } from '@/lib/i18n';

export interface VideoMoment {
  position: number;
  /** When the step began, in milliseconds from the start of the pass. */
  atMs: number;
}

/**
 * The screen video of one pass. Each failed step gets a button that jumps to a little before it began.
 * The video is a plain file from the app's own address, so it plays behind the strict CSP.
 */
export function RunVideo({ videoId, moments }: { videoId: string; moments: VideoMoment[] }) {
  const ref = useRef<HTMLVideoElement>(null);
  const jump = (ms: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = Math.max(0, ms / 1000 - 1);
    void v.play().catch(() => undefined);
  };
  return (
    <section aria-label={t('video.title')} className="space-y-2">
      <h4 className="text-sm font-medium">{t('video.title')}</h4>
      <video
        ref={ref}
        controls
        preload="metadata"
        src={`/api/v1/artifacts/${videoId}/content`}
        className="w-full max-w-3xl rounded border border-border bg-black"
      >
        <a href={`/api/v1/artifacts/${videoId}/content`} download>
          {t('video.download')}
        </a>
      </video>
      <div className="flex flex-wrap items-center gap-2">
        {moments.map((m) => (
          <button
            key={m.position}
            type="button"
            onClick={() => jump(m.atMs)}
            className="inline-flex min-h-10 items-center rounded-control border border-border bg-surface px-3 text-sm hover:bg-soft"
          >
            {t('video.jump', { n: String(m.position + 1) })}
          </button>
        ))}
        <a href={`/api/v1/artifacts/${videoId}/content`} download className="text-sm underline">
          {t('video.download')}
        </a>
      </div>
    </section>
  );
}

/** Moments of the failed steps that have a time, for {@link RunVideo}. */
export function failedMoments(
  steps: { position: number; status: string; atMs: number | null; durationMs: number }[],
): VideoMoment[] {
  return steps
    .filter((s) => s.status === 'FAILED' && s.atMs !== null)
    .map((s) => ({ position: s.position, atMs: Math.max(0, (s.atMs ?? 0) - s.durationMs) }));
}
