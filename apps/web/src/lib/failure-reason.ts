import { t, type MessageKey } from '@/lib/i18n';

/** What the run page knows about a failed step. Everything here is already masked by the worker. */
export type FailedStep = {
  description: string;
  error: string | null;
  pageUrl: string | null;
  locator: string | null;
  api?: { response?: { status: number } } | null;
};

type Kind = 'button' | 'field' | 'link' | 'element';

function kindOf(description: string): Kind {
  if (/\b(type|fill|enter|field|input|select|choose)\b/i.test(description)) return 'field';
  if (/\blink\b/i.test(description)) return 'link';
  if (/\b(click|press|tap|button|submit)\b/i.test(description)) return 'button';
  return 'element';
}

/** The address without its query string or fragment, which can carry tokens. */
export function safePageUrl(url: string | null): string {
  if (!url) return '';
  return url.split(/[?#]/)[0] ?? '';
}

/**
 * One plain sentence for why a step failed, or null when the cause is not clear.
 * It sorts the worker's error text into groups; it never guesses beyond them.
 */
export function plainReason(step: FailedStep): string | null {
  const status = step.api?.response?.status;
  if (status !== undefined) {
    if (status === 401 || status === 403) return t('failure.apiAuth', { n: String(status) });
    if (status === 404) return t('failure.apiMissing');
    if (status >= 500) return t('failure.apiServer', { n: String(status) });
    if (status >= 400) return t('failure.apiRejected', { n: String(status) });
  }
  const e = step.error ?? '';
  if (!e) return null;
  if (/which is not allowed/i.test(e)) return t('failure.blocked');
  if (/could not be reached|net::ERR|ENOTFOUND|ECONNREFUSED/i.test(e))
    return t('failure.unreachable');
  if (/page did not load/i.test(e)) return t('failure.slowPage');
  if (/Could not find the element/i.test(e)) {
    const kind = kindOf(step.description);
    return t(`failure.notFound.${kind}` as MessageKey);
  }
  const m = /Expected (.+?) but the page had (.+?)\. Update/.exec(e);
  if (m) return t('failure.differs', { want: m[1] ?? '', got: m[2] ?? '' });
  if (/still visible/i.test(e)) return t('failure.stillVisible');
  if (/not visible/i.test(e)) return t('failure.notVisible');
  if (/different number of matching/i.test(e)) return t('failure.count');
  if (/check failed/i.test(e)) return t('failure.checkFailed');
  if (/needs a browser|needs a phone/i.test(e)) return t('failure.needsBrowser');
  if (/custom .* could not find an element/i.test(e)) return t('failure.notFound.element');
  return null;
}

/**
 * The text copied for Claude. Only values the run page already shows go in, page addresses lose their
 * query string, and no screenshots, traces or files are included.
 */
export function claudeRequest(input: {
  testName: string;
  step: FailedStep;
  position: number;
  logs: { kind: string; text: string }[];
  runUrl: string;
}): string {
  const { step } = input;
  const reason = plainReason(step) ?? t('failure.unclear');
  const lines = [
    t('failure.req.intro', { test: input.testName }),
    '',
    `${t('failure.req.step')}: ${String(input.position + 1)}. ${step.description}`,
    `${t('failure.req.reason')}: ${reason}`,
  ];
  if (step.error) lines.push(`${t('failure.req.error')}: ${step.error}`);
  const page = safePageUrl(step.pageUrl);
  if (page) lines.push(`${t('failure.req.page')}: ${page}`);
  if (step.locator) lines.push(`${t('failure.req.locator')}: ${step.locator}`);
  const logs = input.logs.slice(-5);
  if (logs.length) {
    lines.push('', `${t('failure.req.logs')}:`);
    for (const l of logs) lines.push(`- [${l.kind}] ${l.text}`);
  }
  lines.push('', `${t('failure.req.run')}: ${input.runUrl}`, '', t('failure.req.ask'));
  return lines.join('\n');
}
