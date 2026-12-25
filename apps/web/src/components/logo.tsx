import { t } from '@/lib/i18n';

/**
 * The FlowTest QA logo. `full` is the wordmark with the swoosh; `mark` is the "F" with the check, for
 * small spaces. Both are trimmed to the artwork. The full logo has a soft white glow baked into the
 * image, and the mark gets the same glow from CSS, so the dark navy lettering stays readable on dark
 * surfaces without a white box behind it.
 */
export function Logo({
  variant = 'full',
  className = '',
}: {
  variant?: 'full' | 'mark';
  className?: string;
}) {
  return (
    <span className={`inline-flex shrink-0 ${className}`}>
      {variant === 'full' ? (
        <img
          src="/brand/flowtest-qa-logo.png"
          alt={t('app.name')}
          width={796}
          height={212}
          className="h-auto w-full"
        />
      ) : (
        <img
          src="/brand/flowtest-mark.png"
          alt={t('app.name')}
          width={255}
          height={181}
          className="size-full object-contain [filter:drop-shadow(0_0_3px_rgba(255,255,255,0.9))_drop-shadow(0_0_6px_rgba(255,255,255,0.5))]"
        />
      )}
    </span>
  );
}
