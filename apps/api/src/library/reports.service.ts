import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { RunsService } from './runs.service.js';

type Format = 'csv' | 'xlsx' | 'pdf' | 'junit';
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

const KIND_LABEL = { UI: 'UI test', API: 'API test', UI_API: 'UI + API test' } as const;

/** Turns runs into files people can attach to a ticket or send to a manager. */
@Injectable()
export class ReportsService {
  constructor(@Inject(RunsService) private readonly runs: RunsService) {}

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
          s.error ?? '',
        ]);
    return {
      title: `Run report: ${r.testName}`,
      facts: [
        `Result: ${r.status}`,
        `Type: ${KIND_LABEL[r.kind]}`,
        r.kind === 'API'
          ? `Test version ${r.testVersion}, ${r.environmentName ?? 'no environment'}`
          : `Test version ${r.testVersion}, ${r.browser}, ${r.viewport}, ${r.environmentName ?? 'no environment'}`,
        `Started: ${when(r.startedAt ?? r.createdAt)}`,
        `Finished: ${when(r.finishedAt)}`,
        ...(r.error ? [`Note: ${r.error}`] : []),
      ],
      head: ['Attempt', 'Row', 'Step', 'What it does', 'Result', 'Seconds', 'Problem'],
      rows,
    };
  }

  private async suiteTable(userId: string, id: string): Promise<Table> {
    const sr = await this.runs.getSuiteRun(userId, id);
    return {
      title: `Suite run report: ${sr.name}`,
      facts: [
        `Result: ${sr.status}`,
        `${sr.counts.total} tests: ${sr.counts.passed} passed, ${sr.counts.failed} failed, ${sr.counts.other} cancelled`,
        `Started: ${when(sr.createdAt)}`,
      ],
      head: ['Test', 'Type', 'Result', 'Browser', 'Environment', 'Attempts', 'Started', 'Problem'],
      rows: sr.runs.map((r) => [
        r.testName,
        KIND_LABEL[r.kind],
        r.status,
        r.kind === 'API' ? '' : r.browser,
        r.environmentName ?? '',
        String(r.attempts),
        when(r.startedAt ?? r.createdAt),
        r.error ?? '',
      ]),
    };
  }

  private async render(
    t: Table,
    format: Format,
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
