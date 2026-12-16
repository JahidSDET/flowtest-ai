import { checkTarget, type TargetPolicy } from './targets.js';
import { createHmac } from 'node:crypto';
import nodemailer from 'nodemailer';

/** What a message says about a finished run (or suite run). No secrets, no step contents. */
export interface RunNotice {
  kind: 'run' | 'suite_run';
  /** PASSED, FAILED, ERROR, TIMED_OUT or CANCELLED */
  status: string;
  name: string;
  projectName: string;
  environmentName: string | null;
  /** Where to open it in FlowTest. */
  url: string;
  durationSeconds: number | null;
  /** For a suite run: how many of its runs passed and failed. */
  counts?: { total: number; passed: number; failed: number };
  /** Plain-language reason or first failed step, when there is one. */
  detail?: string | null;
}

export interface Channel {
  kind: 'WEBHOOK' | 'EMAIL';
  format: 'JSON' | 'SLACK';
  target: string;
  /** Plain-text signing secret (already decrypted). */
  secret?: string | null;
}

export interface SendResult {
  ok: boolean;
  message: string;
}

export const isFailure = (status: string) =>
  status === 'FAILED' || status === 'ERROR' || status === 'TIMED_OUT';

const ICON: Record<string, string> = {
  PASSED: '✅',
  FAILED: '❌',
  ERROR: '⚠️',
  TIMED_OUT: '⏱️',
  CANCELLED: '⏹️',
};
const WORDS: Record<string, string> = {
  PASSED: 'passed',
  FAILED: 'failed',
  ERROR: 'could not run',
  TIMED_OUT: 'timed out',
  CANCELLED: 'was cancelled',
};

export function headline(n: RunNotice): string {
  const what = n.kind === 'suite_run' ? `Suite "${n.name}"` : `Test "${n.name}"`;
  return `${ICON[n.status] ?? ''} ${what} ${WORDS[n.status] ?? n.status.toLowerCase()} in ${n.projectName}`.trim();
}

export function bodyText(n: RunNotice): string {
  const lines = [headline(n)];
  if (n.environmentName) lines.push(`Environment: ${n.environmentName}`);
  if (n.counts)
    lines.push(`${n.counts.passed} of ${n.counts.total} passed, ${n.counts.failed} failed`);
  if (n.durationSeconds !== null) lines.push(`Took ${n.durationSeconds} s`);
  if (n.detail) lines.push(n.detail);
  lines.push(`Open it: ${n.url}`);
  return lines.join('\n');
}

export function webhookBody(c: Channel, n: RunNotice): string {
  if (c.format === 'SLACK') return JSON.stringify({ text: bodyText(n) });
  return JSON.stringify({ event: `${n.kind}.finished`, text: headline(n), ...n });
}

/** Posts to a web address. Signed with HMAC-SHA256 when the channel has a secret. */
export async function sendWebhook(
  c: Channel,
  n: RunNotice,
  policy: TargetPolicy = { blockPrivate: false },
): Promise<SendResult> {
  const body = webhookBody(c, n);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (c.secret)
    headers['X-FlowTest-Signature'] =
      `sha256=${createHmac('sha256', c.secret).update(body).digest('hex')}`;
  const check = await checkTarget(c.target, policy);
  if (!check.ok) return { ok: false, message: check.reason };
  try {
    const res = await fetch(c.target, {
      method: 'POST',
      headers,
      body,
      // A receiver that redirects could point this server at an address that was never checked.
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status >= 300 && res.status < 400)
      return {
        ok: false,
        message: 'The receiver answered with a redirect. Use the final web address instead.',
      };
    return res.ok
      ? { ok: true, message: `Delivered (${res.status}).` }
      : {
          ok: false,
          message: `The receiver answered ${res.status}. Check the web address and that it accepts POST requests.`,
        };
  } catch (e) {
    return {
      ok: false,
      message: `Could not reach the web address (${e instanceof Error ? e.message : 'unknown error'}). Check it and that this server may connect to it.`,
    };
  }
}

export function emailAvailable(env: { SMTP_URL?: string | undefined }): boolean {
  return Boolean(env.SMTP_URL?.trim());
}

export async function sendEmail(
  c: Channel,
  n: RunNotice,
  env: { SMTP_URL?: string | undefined; SMTP_FROM?: string | undefined },
): Promise<SendResult> {
  if (!emailAvailable(env))
    return {
      ok: false,
      message:
        'This install has no email server set. Ask an admin to set SMTP_URL, or use a webhook.',
    };
  try {
    const transport = nodemailer.createTransport(env.SMTP_URL!);
    await transport.sendMail({
      from: env.SMTP_FROM ?? 'FlowTest <noreply@localhost>',
      to: c.target,
      subject: headline(n),
      text: bodyText(n),
    });
    return { ok: true, message: 'Email sent.' };
  } catch (e) {
    return {
      ok: false,
      message: `The email could not be sent (${e instanceof Error ? e.message : 'unknown error'}). Check SMTP_URL.`,
    };
  }
}

export const send = (
  c: Channel,
  n: RunNotice,
  env: { SMTP_URL?: string | undefined; SMTP_FROM?: string | undefined },
  policy?: TargetPolicy,
) => (c.kind === 'EMAIL' ? sendEmail(c, n, env) : sendWebhook(c, n, policy));
