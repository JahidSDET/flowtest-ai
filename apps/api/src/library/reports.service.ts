import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { phoneOf } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import type { StorageDriver } from '@flowtest/server-kit';
import { PRISMA, STORAGE } from '../common/tokens.js';
import { RunsService } from './runs.service.js';
import { renderHtmlReport, type HtmlTest } from './report-html.js';

type Format = 'csv' | 'xlsx' | 'pdf' | 'junit' | 'html';
type RunDetail = Awaited<ReturnType<RunsService['get']>>;
interface Shot {
  bytes: Buffer;
  type: string;
}
/** Pictures that fit in one HTML file before the rest are left out (the file stays easy to email). */
const HTML_PICTURE_BUDGET = 18 * 1024 * 1024;
const BAD = ['FAILED', 'ERROR', 'TIMED_OUT'];
interface Table {
  title: string;
  /** Lines under the title. */
  facts: string[];
  head: string[];
  rows: string[][];
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** A spreadsheet reads a cell starting with = + - @ as a formula; neutralize that. */
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const seconds = (ms: number) => (ms / 1000).toFixed(1);
const when = (iso: string | null) =>
  iso ? new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '';

const HTML_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** One line per random value the run made; passwords and secret names show as ••••. */
function generatedFacts(all: RunDetail['generatedValues'] | undefined): string[] {
  const listed = (all ?? []).filter((v) => v.source !== 'token');
  const shown = listed.slice(0, 20);
  const more = listed.length - shown.length;
  return [
    ...shown.map((v) => `Generated ${v.name}: ${v.secret || v.value === null ? '••••' : v.value}`),
    ...(more > 0 ? [`…and ${String(more)} more generated values`] : []),
  ];
}

const KIND_LABEL = { UI: 'UI test', API: 'API test', UI_API: 'UI + API test' } as const;

/** Turns runs into files people can attach to a ticket or send to a manager. */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(RunsService) private readonly runs: RunsService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  /** Reads screenshots in the order given until the budget is used up. Missing files are skipped. */
  private async loadShots(ids: string[], budget: number, types: string[]) {
    const out = new Map<string, Shot>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.artifact.findMany({
      where: { id: { in: ids } },
      select: { id: true, storageKey: true, contentType: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    let used = 0;
    for (const id of ids) {
      const a = byId.get(id);
      if (!a || !types.includes(a.contentType)) continue;
      const bytes = await this.storage.get(a.storageKey).catch(() => null);
      if (!bytes) continue;
      if (used + bytes.length > budget) continue;
      used += bytes.length;
      out.set(id, { bytes, type: a.contentType });
    }
    return out;
  }

  private shotIds(details: RunDetail[]) {
    const bad: string[] = [];
    const rest: string[] = [];
    for (const d of details)
      for (const res of d.results)
        for (const st of res.steps)
          if (st.screenshotId) (BAD.includes(st.status) ? bad : rest).push(st.screenshotId);
    return [...bad, ...rest];
  }

  private htmlTest(d: RunDetail, shots: Map<string, Shot>): HtmlTest {
    return {
      name: d.testName,
      status: d.status,
      error: d.error,
      facts: [
        `Type: ${KIND_LABEL[d.kind]}`,
        d.kind === 'API'
          ? `Test version ${d.testVersion}, ${d.environmentName ?? 'no environment'}`
          : `Test version ${d.testVersion}, ${d.browser}, ${phoneOf(d.viewport)?.name ?? d.viewport}, ${d.environmentName ?? 'no environment'}`,
        `Started: ${when(d.startedAt ?? d.createdAt)}`,
        `Finished: ${when(d.finishedAt)}`,
        ...generatedFacts(d.generatedValues),
      ],
      apiStats: apiStats(d.results),
      attempts: d.results.map((res) => ({
        label: `Attempt ${res.attempt}${res.rowLabel ? `, row ${res.rowLabel}` : ''}`,
        status: res.status,
        durationMs: res.durationMs,
        error: res.error,
        steps: res.steps.map((st) => {
          const shot = st.screenshotId ? shots.get(st.screenshotId) : undefined;
          return {
            position: st.position,
            description: st.description,
            status: st.status,
            durationMs: st.durationMs,
            error: st.error,
            pageUrl: st.pageUrl,
            api: st.api
              ? {
                  ms: st.api.durationMs,
                  sizeBytes: st.api.response?.sizeBytes ?? null,
                  status: st.api.response?.status ?? null,
                }
              : null,
            image: shot ? `data:${shot.type};base64,${shot.bytes.toString('base64')}` : null,
          };
        }),
      })),
    };
  }

  private async htmlReport(userId: string, runId: string) {
    const d = await this.runs.get(userId, runId);
    const shots = await this.loadShots(this.shotIds([d]), HTML_PICTURE_BUDGET, HTML_TYPES);
    return renderHtmlReport({
      title: `Run report: ${d.testName}`,
      generated: when(new Date().toISOString()),
      facts: [`Result: ${d.status}`],
      tests: [this.htmlTest(d, shots)],
    });
  }

  private async htmlSuiteReport(userId: string, id: string) {
    const sr = await this.runs.getSuiteRun(userId, id);
    const details = await Promise.all(sr.runs.map((r) => this.runs.get(userId, r.id)));
    const shots = await this.loadShots(this.shotIds(details), HTML_PICTURE_BUDGET, HTML_TYPES);
    return renderHtmlReport({
      title: `Suite run report: ${sr.name}`,
      generated: when(new Date().toISOString()),
      facts: [`Result: ${sr.status}`, `Started: ${when(sr.createdAt)}`],
      summary: {
        total: sr.counts.total,
        passed: sr.counts.passed,
        failed: sr.counts.failed,
        other: sr.counts.other,
      },
      tests: details.map((d) => this.htmlTest(d, shots)),
    });
  }

  private async runTable(userId: string, runId: string): Promise<Table> {
    const r = await this.runs.get(userId, runId);
    const rows: string[][] = [];
    for (const res of r.results)
      for (const s of res.steps)
        rows.push([
          String(res.attempt),
          res.rowLabel ?? '',
          String(s.position + 1),
          s.description,
          s.status,
          seconds(s.durationMs),
          s.api ? String(Math.round(s.api.durationMs)) : '',
          s.api?.response?.sizeBytes !== undefined ? String(s.api.response.sizeBytes) : '',
          s.error ?? '',
        ]);
    return {
      title: `Run report: ${r.testName}`,
      facts: [
        `Result: ${r.status}`,
        `Type: ${KIND_LABEL[r.kind]}`,
        r.kind === 'API'
          ? `Test version ${r.testVersion}, ${r.environmentName ?? 'no environment'}`
          : `Test version ${r.testVersion}, ${r.browser}, ${phoneOf(r.viewport)?.name ?? r.viewport}, ${r.environmentName ?? 'no environment'}`,
        `Started: ${when(r.startedAt ?? r.createdAt)}`,
        `Finished: ${when(r.finishedAt)}`,
        ...(r.error ? [`Note: ${r.error}`] : []),
      ],
      head: [
        'Attempt',
        'Row',
        'Step',
        'What it does',
        'Result',
        'Seconds',
        'API response (ms)',
        'API response size (bytes)',
        'Problem',
      ],
      rows,
    };
  }

  private async suiteTable(userId: string, id: string): Promise<Table> {
    const sr = await this.runs.getSuiteRun(userId, id);
    const stats = new Map<string, ReturnType<typeof apiStats>>();
    await Promise.all(
      sr.runs
        .filter((r) => r.kind !== 'UI')
        .map(async (r) => stats.set(r.id, apiStats((await this.runs.get(userId, r.id)).results))),
    );
    return {
      title: `Suite run report: ${sr.name}`,
      facts: [
        `Result: ${sr.status}`,
        `${sr.counts.total} tests: ${sr.counts.passed} passed, ${sr.counts.failed} failed, ${sr.counts.other} cancelled`,
        `Started: ${when(sr.createdAt)}`,
      ],
      head: [
        'Test',
        'Type',
        'Result',
        'Browser',
        'Environment',
        'Attempts',
        'Started',
        'API calls',
        'Average response (ms)',
        'Slowest response (ms)',
        'Problem',
      ],
      rows: sr.runs.map((r) => [
        r.testName,
        KIND_LABEL[r.kind],
        r.status,
        r.kind === 'API' ? '' : r.browser,
        r.environmentName ?? '',
        String(r.attempts),
        when(r.startedAt ?? r.createdAt),
        String(stats.get(r.id)?.calls ?? ''),
        String(stats.get(r.id)?.avgMs ?? ''),
        String(stats.get(r.id)?.maxMs ?? ''),
        r.error ?? '',
      ]),
    };
  }

  private async render(
    t: Table,
    format: Exclude<Format, 'html' | 'junit'>,
  ): Promise<{ bytes: Buffer; type: string; ext: string }> {
    if (format === 'csv') {
      const lines = [[t.title], ...t.facts.map((f) => [f]), [], t.head, ...t.rows].map((r) =>
        r.map((c) => csvCell(safe(c))).join(','),
      );
      // The byte order mark lets Excel open non-English text correctly.
      return {
        bytes: Buffer.from('﻿' + lines.join('\r\n') + '\r\n'),
        type: 'text/csv; charset=utf-8',
        ext: 'csv',
      };
    }
    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Report');
      ws.addRow([t.title]).font = { bold: true, size: 14 };
      t.facts.forEach((f) => ws.addRow([f]));
      ws.addRow([]);
      ws.addRow(t.head).font = { bold: true };
      t.rows.forEach((r) => ws.addRow(r.map(safe)));
      ws.columns.forEach((c) => (c.width = 22));
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      return {
        bytes: buf,
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ext: 'xlsx',
      };
    }
    const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) =>
      doc.on('end', () => resolve(Buffer.concat(chunks))),
    );
    doc.fontSize(16).text(t.title).moveDown(0.5).fontSize(10);
    t.facts.forEach((f) => doc.text(f));
    doc.moveDown();
    const widths =
      t.head.length === 7 && t.head[0] === 'Attempt'
        ? [45, 50, 35, 250, 55, 50, 270]
        : [200, 60, 70, 100, 50, 130, 130];
    const line = (cells: string[], bold = false) => {
      const y = doc.y;
      let x = 40;
      let height = 12;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      cells.forEach((c, i) => {
        const w = widths[i] ?? 80;
        height = Math.max(height, doc.heightOfString(c, { width: w - 4 }));
        void x;
        x += w;
      });
      if (y + height > doc.page.height - 50) doc.addPage();
      const top = doc.y;
      x = 40;
      cells.forEach((c, i) => {
        doc.text(c, x, top, { width: (widths[i] ?? 80) - 4 });
        x += widths[i] ?? 80;
      });
      doc.y = top + height + 2;
      doc.x = 40;
    };
    line(t.head, true);
    t.rows.forEach((r) => line(r));
    doc.end();
    return { bytes: await done, type: 'application/pdf', ext: 'pdf' };
  }

  /** The suite PDF: totals first, the table of tests, then a short section for each failed test. */
  private async suitePdf(userId: string, id: string): Promise<Buffer> {
    const sr = await this.runs.getSuiteRun(userId, id);
    const failedRuns = sr.runs.filter((r) => BAD.includes(r.status));
    const details = await Promise.all(failedRuns.map((r) => this.runs.get(userId, r.id)));
    // The picture of the failing step of each failed test.
    const failing = details.map((d) => {
      const last = Math.max(1, ...d.results.map((x) => x.attempt));
      const res = [...d.results].reverse().find((x) => x.attempt === last);
      const step = res?.steps.find((st) => BAD.includes(st.status)) ?? null;
      return { d, step, error: step?.error ?? res?.error ?? d.error };
    });
    const shots = await this.loadShots(
      failing.flatMap((f) => (f.step?.screenshotId ? [f.step.screenshotId] : [])),
      30 * 1024 * 1024,
      ['image/png', 'image/jpeg'],
    );

    const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) =>
      doc.on('end', () => resolve(Buffer.concat(chunks))),
    );
    const bottom = () => doc.page.height - 50;
    doc.font('Helvetica-Bold').fontSize(18).text(`Suite run report: ${sr.name}`);
    doc.font('Helvetica').fontSize(10).fillColor('#444');
    doc.text(`Result: ${sr.status}    Started: ${when(sr.createdAt)}`).moveDown(0.8);
    // Totals first: the one thing a manager needs.
    const c = sr.counts;
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(14);
    doc.text(`${c.total} tests: `, { continued: true });
    doc.fillColor('#1d7a3e').text(`${c.passed} passed`, { continued: true });
    doc.fillColor('#000').text(', ', { continued: true });
    doc
      .fillColor(c.failed > 0 ? '#b3261e' : '#000')
      .text(`${c.failed} failed`, { continued: true });
    doc.fillColor('#000').text(`, ${c.other} cancelled`).moveDown(0.8);

    const widths = [260, 60, 70, 100, 50, 130, 70];
    const heads = ['Test', 'Type', 'Result', 'Browser', 'Tries', 'Started', ''];
    const row = (cells: string[], bold = false, tint?: string) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      let h = 12;
      cells.forEach((cell, i) => {
        h = Math.max(h, doc.heightOfString(cell, { width: (widths[i] ?? 80) - 4 }));
      });
      if (doc.y + h > bottom()) doc.addPage();
      const top = doc.y;
      if (tint)
        doc
          .save()
          .rect(38, top - 1, 700, h + 2)
          .fill(tint)
          .restore();
      let x = 40;
      doc.fillColor('#000');
      cells.forEach((cell, i) => {
        doc.text(cell, x, top, { width: (widths[i] ?? 80) - 4 });
        x += widths[i] ?? 80;
      });
      doc.y = top + h + 3;
      doc.x = 40;
    };
    row(heads, true);
    // Failed tests first in the table too.
    const ordered = [...sr.runs].sort(
      (a, b) => Number(BAD.includes(b.status)) - Number(BAD.includes(a.status)),
    );
    for (const r of ordered)
      row(
        [
          r.testName,
          KIND_LABEL[r.kind],
          r.status,
          r.kind === 'API' ? '' : r.browser,
          String(r.attempts),
          when(r.startedAt ?? r.createdAt),
          '',
        ],
        false,
        BAD.includes(r.status) ? '#fbe7e5' : undefined,
      );

    if (failing.length > 0) {
      doc.addPage();
      doc.fillColor('#000').font('Helvetica-Bold').fontSize(14).text('Failed tests').moveDown(0.5);
      for (const f of failing) {
        const shot = f.step?.screenshotId ? shots.get(f.step.screenshotId) : undefined;
        const errorText = f.error ?? 'No error message was recorded.';
        doc.font('Helvetica').fontSize(9);
        const textHeight =
          16 +
          (f.step ? 14 : 0) +
          doc.heightOfString(errorText.slice(0, 1200), { width: 700 }) +
          (shot ? 190 : 0);
        if (doc.y + Math.min(textHeight, 400) > bottom()) doc.addPage();
        doc.font('Helvetica-Bold').fontSize(11).fillColor('#b3261e').text(f.d.testName);
        doc.font('Helvetica').fontSize(9).fillColor('#000');
        if (f.step) doc.text(`Failing step ${f.step.position + 1}: ${f.step.description}`);
        doc.fillColor('#b3261e').text(errorText.slice(0, 1200), { width: 700 }).fillColor('#000');
        if (shot) {
          doc.moveDown(0.3);
          try {
            if (doc.y + 180 > bottom()) doc.addPage();
            const y = doc.y;
            doc.image(shot.bytes, 40, y, { fit: [320, 175] });
            doc.y = y + 180;
          } catch {
            // A picture that cannot be read is skipped; the text above still says what failed.
          }
        }
        doc.x = 40;
        doc.moveDown(0.8);
      }
    }
    doc.end();
    return done;
  }

  /** JUnit XML, the format CI tools such as Jenkins, GitLab and GitHub test reporters read. */
  private junit(
    suiteName: string,
    cases: {
      name: string;
      className: string;
      seconds: number;
      failure?: string;
      error?: string;
      skipped?: boolean;
      /** Notes and saved values from the run, shown as system-out in CI tools. */
      output?: string;
    }[],
  ) {
    // Control characters are not allowed in XML 1.0, so they are dropped.
    const esc = (v: string) =>
      [...v]
        .filter((ch) => {
          const n = ch.charCodeAt(0);
          return n >= 0x20 || n === 0x09 || n === 0x0a || n === 0x0d;
        })
        .join('')
        .replace(
          /[<>&"']/g,
          (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!,
        );
    const failures = cases.filter((c) => c.failure).length;
    const errors = cases.filter((c) => c.error).length;
    const skipped = cases.filter((c) => c.skipped).length;
    const time = cases.reduce((n, c) => n + c.seconds, 0).toFixed(3);
    const body = cases
      .map((c) => {
        const open = `    <testcase name="${esc(c.name)}" classname="${esc(c.className)}" time="${c.seconds.toFixed(3)}"`;
        const out = c.output ? `\n      <system-out>${esc(c.output)}</system-out>` : '';
        if (c.failure)
          return `${open}>\n      <failure message="${esc(c.failure.split('\n')[0]!.slice(0, 300))}">${esc(c.failure)}</failure>${out}\n    </testcase>`;
        if (c.error)
          return `${open}>\n      <error message="${esc(c.error.split('\n')[0]!.slice(0, 300))}">${esc(c.error)}</error>${out}\n    </testcase>`;
        if (c.skipped) return `${open}>\n      <skipped/>${out}\n    </testcase>`;
        return out ? `${open}>${out}\n    </testcase>` : `${open}/>`;
      })
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="${esc(suiteName)}" tests="${cases.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${time}">\n  <testsuite name="${esc(suiteName)}" tests="${cases.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${time}">\n${body}\n  </testsuite>\n</testsuites>\n`;
  }

  private junitOut(xml: string) {
    return { bytes: Buffer.from(xml), type: 'application/xml; charset=utf-8', ext: 'xml' };
  }

  async runReport(userId: string, runId: string, format: Format) {
    if (format === 'html') {
      return {
        bytes: Buffer.from(await this.htmlReport(userId, runId)),
        type: 'text/html; charset=utf-8',
        name: `flowtest-run-${runId.slice(0, 8)}.html`,
      };
    }
    if (format === 'junit') {
      const r = await this.runs.get(userId, runId);
      const finalAttempt = Math.max(1, ...r.results.map((x) => x.attempt));
      const rows = r.results.filter((x) => x.attempt === finalAttempt);
      const cases = (rows.length ? rows : [null]).map((res) => {
        const status = res?.status ?? r.status;
        const message =
          res?.steps.find((s) => s.error)?.error ?? res?.error ?? r.error ?? `The run ${status}.`;
        const failed = status === 'FAILED';
        const broken = status === 'ERROR' || status === 'TIMED_OUT';
        return {
          name: res?.rowLabel ? `${r.testName} (${res.rowLabel})` : r.testName,
          className: r.testName,
          seconds: (res?.durationMs ?? 0) / 1000,
          // "Add a note to the report" and "Save value from page" steps write their text into the step description.
          ...(res?.steps.some((s) => /^(Note: |Saved ")/.test(s.description))
            ? {
                output: res.steps
                  .filter((s) => /^(Note: |Saved ")/.test(s.description))
                  .map((s) => s.description)
                  .join('\n'),
              }
            : {}),
          ...(failed ? { failure: message } : {}),
          ...(broken ? { error: message } : {}),
          ...(status === 'CANCELLED' || status === 'QUEUED' || status === 'RUNNING'
            ? { skipped: true }
            : {}),
        };
      });
      return {
        ...this.junitOut(this.junit(r.testName, cases)),
        name: `flowtest-run-${runId.slice(0, 8)}.xml`,
      };
    }
    const out = await this.render(await this.runTable(userId, runId), format);
    return { ...out, name: `flowtest-run-${runId.slice(0, 8)}.${out.ext}` };
  }

  async suiteRunReport(userId: string, id: string, format: Format) {
    if (format === 'html') {
      return {
        bytes: Buffer.from(await this.htmlSuiteReport(userId, id)),
        type: 'text/html; charset=utf-8',
        name: `flowtest-suite-run-${id.slice(0, 8)}.html`,
      };
    }
    if (format === 'pdf') {
      return {
        bytes: await this.suitePdf(userId, id),
        type: 'application/pdf',
        name: `flowtest-suite-run-${id.slice(0, 8)}.pdf`,
      };
    }
    if (format === 'junit') {
      const sr = await this.runs.getSuiteRun(userId, id);
      const cases = sr.runs.map((r) => {
        const secs =
          r.startedAt && r.finishedAt
            ? (Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000
            : 0;
        const message = r.error ?? `The test ${r.status}.`;
        return {
          name: r.testName,
          className: sr.name,
          seconds: secs,
          ...(r.status === 'FAILED' ? { failure: message } : {}),
          ...(r.status === 'ERROR' || r.status === 'TIMED_OUT' ? { error: message } : {}),
          ...(r.status === 'CANCELLED' || r.status === 'QUEUED' || r.status === 'RUNNING'
            ? { skipped: true }
            : {}),
        };
      });
      return {
        ...this.junitOut(this.junit(sr.name, cases)),
        name: `flowtest-suite-run-${id.slice(0, 8)}.xml`,
      };
    }
    const out = await this.render(await this.suiteTable(userId, id), format);
    return { ...out, name: `flowtest-suite-run-${id.slice(0, 8)}.${out.ext}` };
  }
}

/** API calls in the last attempt of a run: how many, the average and the slowest response time. */
function apiStats(
  results: { attempt: number; steps: { api: { durationMs: number } | null }[] }[],
): { calls: number; avgMs: number; maxMs: number } | null {
  const last = Math.max(0, ...results.map((r) => r.attempt));
  const times = results
    .filter((r) => r.attempt === last)
    .flatMap((r) => r.steps.flatMap((s) => (s.api ? [s.api.durationMs] : [])));
  if (!times.length) return null;
  return {
    calls: times.length,
    avgMs: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
    maxMs: Math.round(Math.max(...times)),
  };
}
