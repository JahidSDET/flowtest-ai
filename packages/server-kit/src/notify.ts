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
  /** Set when this run passed after others failed: how many runs in a row had failed. */
  recovered?: { failedRuns: number };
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
  if (n.recovered) return `✅ ${what} is passing again in ${n.projectName}`;
  return `${ICON[n.status] ?? ''} ${what} ${WORDS[n.status] ?? n.status.toLowerCase()} in ${n.projectName}`.trim();
}

export function bodyText(n: RunNotice): string {
  const lines = [headline(n)];
  if (n.environmentName) lines.push(`Environment: ${n.environmentName}`);
  if (n.recovered)
    lines.push(
      `It had failed ${n.recovered.failedRuns} ${n.recovered.failedRuns === 1 ? 'time' : 'times'} in a row.`,
    );
  if (n.counts)
    lines.push(`${n.counts.passed} of ${n.counts.total} passed, ${n.counts.failed} failed`);
  if (n.durationSeconds !== null) lines.push(`Took ${n.durationSeconds} s`);
  if (n.detail) lines.push(n.detail);
  lines.push(`Open it: ${n.url}`);
  return lines.join('\n');
}

/** Slack treats & < > as markup, so text from tests and sites is escaped before it goes in. */
export const slackEscape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const htmlEscape = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const COLOR: Record<string, string> = {
  PASSED: '#2eb67d',
  FAILED: '#e01e5a',
  ERROR: '#ecb22e',
  TIMED_OUT: '#ecb22e',
  CANCELLED: '#9aa0a6',
};

/** A message with a coloured edge, the facts side by side and an "Open report" button. */
export function slackPayload(n: RunNotice) {
  const facts: string[] = [`*Project*\n${slackEscape(n.projectName)}`];
  if (n.environmentName) facts.push(`*Environment*\n${slackEscape(n.environmentName)}`);
  if (n.counts)
    facts.push(
      `*Result*\n${n.counts.passed} of ${n.counts.total} passed, ${n.counts.failed} failed`,
    );
  if (n.durationSeconds !== null) facts.push(`*Took*\n${n.durationSeconds} s`);
  if (n.recovered)
    facts.push(
      `*Failed before*\n${n.recovered.failedRuns} ${n.recovered.failedRuns === 1 ? 'time' : 'times'} in a row`,
    );
  const blocks: unknown[] = [
    { type: 'section', text: { type: 'mrkdwn', text: `*${slackEscape(headline(n))}*` } },
    { type: 'section', fields: facts.map((text) => ({ type: 'mrkdwn', text })) },
  ];
  if (n.detail)
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: slackEscape(n.detail).slice(0, 2800) },
    });
  blocks.push({
    type: 'actions',
    elements: [
      {
        type: 'button',
        text: { type: 'plain_text', text: 'Open report' },
        url: n.url,
      },
    ],
  });
  // "text" is what notifications and old clients show.
  return {
    text: headline(n),
    attachments: [{ color: COLOR[n.status] ?? '#9aa0a6', blocks }],
  };
}

/** The same facts as web page text for the email body. */
export function bodyHtml(n: RunNotice): string {
  const row = (k: string, v: string) =>
    `<tr><td style="padding:2px 12px 2px 0;color:#667085">${htmlEscape(k)}</td><td style="padding:2px 0">${htmlEscape(v)}</td></tr>`;
  const rows = [row('Project', n.projectName)];
  if (n.environmentName) rows.push(row('Environment', n.environmentName));
  if (n.counts)
    rows.push(
      row('Result', `${n.counts.passed} of ${n.counts.total} passed, ${n.counts.failed} failed`),
    );
  if (n.durationSeconds !== null) rows.push(row('Took', `${n.durationSeconds} s`));
  if (n.recovered) rows.push(row('Failed before', `${n.recovered.failedRuns} in a row`));
  const url = /^https?:\/\//.test(n.url) ? htmlEscape(n.url) : '#';
  return (
    `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#101828">` +
    `<h2 style="margin:0 0 12px;font-size:18px;border-left:4px solid ${COLOR[n.status] ?? '#9aa0a6'};padding-left:10px">${htmlEscape(headline(n))}</h2>` +
    `<table style="border-collapse:collapse">${rows.join('')}</table>` +
    (n.detail ? `<p style="margin:12px 0">${htmlEscape(n.detail)}</p>` : '') +
    `<p><a href="${url}" style="background:#1f6f54;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open report</a></p>` +
    `</div>`
  );
}

export function webhookBody(c: Channel, n: RunNotice): string {
  if (c.format === 'SLACK') return JSON.stringify(slackPayload(n));
  return JSON.stringify({ event: `${n.kind}.finished`, text: headline(n), ...n });
}

/** Shows enough of a secret web address to recognise it, not enough to use it. */
export function maskWebhookUrl(url: string): string {
  try {
    const u = new URL(url);
    const tail = u.pathname.replace(/\/$/, '').slice(-4);
    return `${u.protocol}//${u.host}/…${tail}`;
  } catch {
    return '…';
  }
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
      from: env.SMTP_FROM ?? 'FlowTest Genius <noreply@localhost>',
      to: c.target,
      subject: headline(n),
      text: bodyText(n),
      html: bodyHtml(n),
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

/** What a channel remembers about one test or suite. */
export interface AlertMemory {
  failing: boolean;
  failStreak: number;
  failingSince: Date | null;
  lastNotifiedAt: Date | null;
}

export interface AlertSettings {
  onlyFailures: boolean;
  onRecovered: boolean;
  /** Minutes before a failure that keeps happening is announced again. Null: never. */
  remindAfterMinutes: number | null;
}

export interface AlertDecision {
  /** What to send, if anything. */
  send: 'failed' | 'recovered' | 'passed' | null;
  /** The memory to store afterwards. Null: leave it as it is (cancelled runs change nothing). */
  next: AlertMemory | null;
  /** Failed runs in a row before this pass (only with "recovered"). */
  failedRuns: number;
}

/**
 * Decides whether a finished run is worth a message. One message when something starts failing,
 * none while it keeps failing (unless a reminder is set), one when it passes again.
 */
export function decideAlert(
  status: string,
  memory: AlertMemory | null,
  settings: AlertSettings,
  now: Date,
): AlertDecision {
  const was = memory ?? { failing: false, failStreak: 0, failingSince: null, lastNotifiedAt: null };
  if (isFailure(status)) {
    const remindMs =
      settings.remindAfterMinutes === null ? null : settings.remindAfterMinutes * 60_000;
    const due =
      !was.failing ||
      (remindMs !== null &&
        (was.lastNotifiedAt === null || now.getTime() - was.lastNotifiedAt.getTime() >= remindMs));
    return {
      send: due ? 'failed' : null,
      failedRuns: 0,
      next: {
        failing: true,
        failStreak: was.failStreak + 1,
        failingSince: was.failing ? was.failingSince : now,
        lastNotifiedAt: due ? now : was.lastNotifiedAt,
      },
    };
  }
  if (status === 'PASSED') {
    const reset = { failing: false, failStreak: 0, failingSince: null, lastNotifiedAt: null };
    if (was.failing)
      return {
        send: settings.onRecovered || !settings.onlyFailures ? 'recovered' : null,
        failedRuns: was.failStreak,
        next: reset,
      };
    return { send: settings.onlyFailures ? null : 'passed', failedRuns: 0, next: reset };
  }
  // Cancelled: says nothing about whether the test works.
  return { send: settings.onlyFailures ? null : 'passed', failedRuns: 0, next: null };
}
