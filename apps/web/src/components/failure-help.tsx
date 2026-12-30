'use client';
import { useState } from 'react';
import { Button } from '@/components/form';
import { claudeRequest, plainReason, type FailedStep } from '@/lib/failure-reason';
import { t } from '@/lib/i18n';

/** The failure in plain words, with a button that copies a ready request for Claude. */
export function FailureHelp({
  testName,
  step,
  position,
  logs,
}: {
  testName: string;
  step: FailedStep;
  position: number;
  logs: { kind: string; text: string }[];
}) {
  const [copied, setCopied] = useState(false);
  const reason = plainReason(step);
  return (
    <div className="mt-2 rounded-md bg-soft p-3 text-sm">
      <p className="font-medium">{reason ?? t('failure.unclear')}</p>
      <div className="mt-2">
        <Button
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(
              claudeRequest({
                testName,
                step,
                position,
                logs,
                runUrl: `${window.location.origin}${window.location.pathname}`,
              }),
            );
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? t('failure.copied') : t('failure.copy')}
        </Button>
      </div>
    </div>
  );
}
