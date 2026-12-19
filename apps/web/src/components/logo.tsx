import { t } from '@/lib/i18n';

/**
 * The FlowTest logo. `full` is the wordmark with the swoosh; `mark` is the "F" with the check, for
 * small spaces. The artwork has dark navy lettering, so on a dark surface it sits on a light panel
 * (`panel` always, or `auto` in dark mode only) to stay readable.
 */
export function Logo({
  variant = 'full',
  panel = 'auto',
  className = '',
}: {
  variant?: 'full' | 'mark';
  panel?: 'auto' | 'always';
  className?: string;
}) {
  const wrap = panel === 'always' ? 'bg-white p-1.5' : 'dark:bg-white dark:p-1.5';
  return (
    <span className={`inline-flex shrink-0 rounded-control ${wrap} ${className}`}>
      {variant === 'full' ? (
        <img
          src="/brand/flowtest-logo.png"
          alt={t('app.name')}
          width={720}
          height={202}
          className="h-auto w-full"
        />
      ) : (
        <img
          src="/brand/flowtest-mark.png"
          alt={t('app.name')}
          width={256}
          height={256}
          className="size-full object-contain"
        />
      )}
    </span>
  );
}
