/**
 * A report as one HTML file with no outside links: the styles and screenshots are inside it,
 * so it can be emailed, attached to a ticket or opened offline.
 */
interface HtmlStep {
  position: number;
  description: string;
  status: string;
  durationMs: number;
  error: string | null;
  pageUrl: string | null;
  /** A data: address, or null when the step has no picture (or it was left out to keep the file small). */
  image: string | null;
  /** For API steps: how long the call took and how big the answer was. */
  api?: { ms: number; sizeBytes: number | null; status: number | null } | null;
}
interface HtmlAttempt {
  label: string;
  status: string;
  durationMs: number;
  error: string | null;
  steps: HtmlStep[];
}
export interface HtmlTest {
  name: string;
  status: string;
  facts: string[];
  error: string | null;
  attempts: HtmlAttempt[];
  /** API calls in the final attempt: how many, and the average and slowest response time. */
  apiStats?: { calls: number; avgMs: number; maxMs: number } | null;
}
export interface HtmlReport {
  title: string;
  generated: string;
  facts: string[];
  /** Shown as numbers on top of a suite report. */
  summary?: { total: number; passed: number; failed: number; other: number };
  tests: HtmlTest[];
}

const esc = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const KNOWN = new Set([
  'PASSED',
  'FAILED',
  'ERROR',
  'TIMED_OUT',
  'CANCELLED',
  'RUNNING',
  'QUEUED',
  'SKIPPED',
]);
const cls = (s: string) => (KNOWN.has(s) ? s.toLowerCase() : 'other');
const label = (s: string) =>
  s
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
const bytes = (n: number) =>
  n < 1024
    ? `${String(n)} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const isBad = (s: string) => s === 'FAILED' || s === 'ERROR' || s === 'TIMED_OUT';

const CSS = `
:root{--bg:#f6f7f5;--card:#fff;--text:#1d2420;--muted:#5d6b63;--line:#dde3df;--good:#1d7a3e;--goodbg:#e3f4e8;--bad:#b3261e;--badbg:#fbe7e5;--warn:#8a6100;--warnbg:#fdf1d3}
@media(prefers-color-scheme:dark){:root{--bg:#121714;--card:#1b231e;--text:#e6ece8;--muted:#9aa8a0;--line:#2c3832;--good:#6fd08e;--goodbg:#173323;--bad:#ff8f86;--badbg:#3a1c19;--warn:#f0c75e;--warnbg:#3a2f12}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1000px;margin:0 auto;padding:24px 16px 64px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 10px}
.muted{color:var(--muted);font-size:13px}.facts{margin:8px 0 0;padding:0;list-style:none;color:var(--muted);font-size:14px}
.badge{display:inline-block;border-radius:999px;padding:1px 10px;font-size:12px;font-weight:600;white-space:nowrap}
.passed{background:var(--goodbg);color:var(--good)}.failed,.error,.timed_out{background:var(--badbg);color:var(--bad)}
.cancelled,.running,.queued,.skipped,.other{background:var(--warnbg);color:var(--warn)}
.cards{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.num{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 18px;min-width:110px}
.num b{display:block;font-size:26px}.num.bad b{color:var(--bad)}.num.good b{color:var(--good)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}th{font-size:12px;color:var(--muted);text-transform:uppercase}
tr:last-child td{border-bottom:0}details.test{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:10px 0}
details.test>summary{cursor:pointer;padding:10px 14px;font-weight:600;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
details.test>.body{padding:0 14px 14px}.err{color:var(--bad);white-space:pre-wrap;font-size:13px;margin:4px 0 0;word-break:break-word}
.step-bad td{background:var(--badbg)}img.shot{max-width:100%;border:1px solid var(--line);border-radius:6px;margin-top:6px;display:block}
details.shot summary{cursor:pointer;color:var(--muted);font-size:13px}.url{color:var(--muted);font-size:12px;word-break:break-all}
@media print{details.test:not([open])>.body{display:block}body{background:#fff}}
`;

function stepRows(steps: HtmlStep[], withApi: boolean) {
  return steps
    .map((s) => {
      const bad = isBad(s.status) ? ' class="step-bad"' : '';
      const shot = s.image
        ? `<details class="shot"${isBad(s.status) ? ' open' : ''}><summary>Screenshot</summary><img class="shot" alt="Screenshot after step ${s.position + 1}" src="${esc(s.image)}"></details>`
        : '';
      return `<tr${bad}><td>${s.position + 1}</td><td>${esc(s.description)}${s.pageUrl ? `<div class="url">${esc(s.pageUrl)}</div>` : ''}${s.error ? `<div class="err">${esc(s.error)}</div>` : ''}${shot}</td><td><span class="badge ${cls(s.status)}">${esc(label(s.status))}</span></td><td>${secs(s.durationMs)}</td>${withApi ? `<td>${s.api ? `${String(Math.round(s.api.ms))} ms${s.api.sizeBytes !== null ? ` · ${bytes(s.api.sizeBytes)}` : ''}` : ''}</td>` : ''}</tr>`;
    })
    .join('');
}

function testBlock(t: HtmlTest, open: boolean) {
  const attempts = t.attempts
    .map(
      (a) =>
        `<h3 style="font-size:14px;margin:14px 0 6px">${esc(a.label)} <span class="badge ${cls(a.status)}">${esc(label(a.status))}</span> <span class="muted">${secs(a.durationMs)}</span></h3>${a.error ? `<p class="err">${esc(a.error)}</p>` : ''}${
          a.steps.length
            ? `<table><thead><tr><th>#</th><th>What it does</th><th>Result</th><th>Time</th>${a.steps.some((s) => s.api) ? '<th>API response</th>' : ''}</tr></thead><tbody>${stepRows(
                a.steps,
                a.steps.some((s) => s.api),
              )}</tbody></table>`
            : '<p class="muted">No steps were recorded.</p>'
        }`,
    )
    .join('');
  return `<details class="test"${open ? ' open' : ''}><summary>${esc(t.name)} <span class="badge ${cls(t.status)}">${esc(label(t.status))}</span></summary><div class="body">${t.facts.length ? `<ul class="facts">${t.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}${t.error ? `<p class="err">${esc(t.error)}</p>` : ''}${attempts}</div></details>`;
}

export function renderHtmlReport(r: HtmlReport): string {
  // Failed tests come first so the problems are the first thing anyone reads.
  const ordered = [...r.tests].sort((a, b) => Number(isBad(b.status)) - Number(isBad(a.status)));
  const summary = r.summary
    ? `<div class="cards"><div class="num"><b>${r.summary.total}</b>Tests</div><div class="num good"><b>${r.summary.passed}</b>Passed</div><div class="num bad"><b>${r.summary.failed}</b>Failed</div><div class="num"><b>${r.summary.other}</b>Cancelled</div></div>`
    : '';
  const anyApi = ordered.some((t) => t.apiStats);
  const overview =
    r.summary && ordered.length > 1
      ? `<h2>Results</h2><table><thead><tr><th>Test</th><th>Result</th>${anyApi ? '<th>API calls</th><th>Average response</th><th>Slowest response</th>' : ''}</tr></thead><tbody>${ordered
          .map(
            (t) =>
              `<tr><td>${esc(t.name)}${t.error ? `<div class="err">${esc(t.error.split('\n')[0]!.slice(0, 300))}</div>` : ''}</td><td><span class="badge ${cls(t.status)}">${esc(label(t.status))}</span></td>${anyApi ? (t.apiStats ? `<td>${String(t.apiStats.calls)}</td><td>${String(t.apiStats.avgMs)} ms</td><td>${String(t.apiStats.maxMs)} ms</td>` : '<td></td><td></td><td></td>') : ''}</tr>`,
          )
          .join('')}</tbody></table><h2>Details</h2>`
      : '';
  const body = ordered.map((t) => testBlock(t, isBad(t.status) || ordered.length === 1)).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.title)}</title><style>${CSS}</style></head>
<body><main><h1>${esc(r.title)}</h1><ul class="facts">${r.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>${summary}${overview}${body}<p class="muted" style="margin-top:32px">Made by FlowTest on ${esc(r.generated)}. This file works offline: everything it shows is inside it.</p></main></body></html>
`;
}
