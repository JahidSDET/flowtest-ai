import { spawn } from 'node:child_process';
import { Script } from 'node:vm';
import type { Page } from '@playwright/test';
import { CUSTOM_TIMEOUT_MS, scanCustomCode, type CodeProblem } from '@flowtest/test-format';
import { SANDBOX_SOURCE } from './sandbox-source.js';

/** One request from the sandboxed code to the page. Only the shapes handled in `createPageHost` are allowed. */
export type SandboxOp = {
  k: string;
  m: string;
  a?: unknown[];
  chain?: { m: string; a: unknown[] }[];
};
export type PageHost = (op: SandboxOp) => Promise<unknown>;

export type SandboxResult = {
  ok: boolean;
  /** Plain-language reason when the step failed. */
  error?: string;
  logs: string[];
  /** Values the code saved with setVariable(). */
  vars: Record<string, string>;
};

const WRAP_LINES = 3;

/**
 * Checks code without running it: the shape (it must be the body of an async function), the syntax,
 * and the names the sandbox does not offer. Every problem comes with the line in the person's code.
 */
export function checkCustomCode(code: string): CodeProblem[] {
  const problems = scanCustomCode(code);
  try {
    // Compiling does not run anything. The three wrapper lines are the same as in the sandbox.
    new Script(
      `(async function (page, inputs, helpers) {\n"use strict";\nconst { assert, fail, expect, log, sleep, setVariable } = helpers;\n${code}\n})`,
      { filename: 'custom-code', lineOffset: -WRAP_LINES },
    );
  } catch (e) {
    const err = e as { message?: string; stack?: string };
    const line = /custom-code:(-?\d+)/.exec(err.stack ?? '')?.[1];
    const n = line ? Number(line) : undefined;
    const raw = (err.message ?? 'The code has a typing mistake.').replace(/\.$/, '');
    problems.push({
      ...(n && n >= 1 ? { line: n } : {}),
      message: `${raw}. Look for a missing bracket, quote or comma at or just before this line.`,
    });
  }
  return problems;
}

/** Node 22.13+ calls the flag --permission; older 20.x and 22.x call it --experimental-permission. */
function permissionFlag(): string {
  const [maj = 0, min = 0] = process.versions.node.split('.').map(Number);
  return maj > 22 || (maj === 22 && min >= 13) ? '--permission' : '--experimental-permission';
}

/**
 * Runs custom code in a separate, locked-down Node process (see sandbox-source.ts). The host answers
 * each page request through `host`; anything else the code tries fails inside the sandbox.
 */
export function runInSandbox(opts: {
  code: string;
  inputs: Record<string, string>;
  host: PageHost;
  timeoutMs?: number;
}): Promise<SandboxResult> {
  const timeoutMs = opts.timeoutMs ?? CUSTOM_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(
      process.execPath,
      [permissionFlag(), '--max-old-space-size=96', '--disable-proto=delete', '-e', SANDBOX_SOURCE],
      { env: {}, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
    );
    const end = (r: SandboxResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(r);
    };
    const timer = setTimeout(
      () =>
        end({
          ok: false,
          error: `The step ran for more than ${String(Math.round(timeoutMs / 1000))} seconds and was stopped. Look for a loop that never ends or a wait that is too long.`,
          logs: [],
          vars: {},
        }),
      timeoutMs,
    );
    child.on('error', () =>
      end({
        ok: false,
        error:
          'The sandbox for custom code could not start on this worker. Check the system health page.',
        logs: [],
        vars: {},
      }),
    );
    child.on('exit', () =>
      end({
        ok: false,
        error:
          'The custom code stopped before it finished (it may have used too much memory). Simplify it and try again.',
        logs: [],
        vars: {},
      }),
    );
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      if (buf.length > 200_000) {
        end({ ok: false, error: 'The custom code produced too much output.', logs: [], vars: {} });
        return;
      }
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: { t: string; id?: number; op?: SandboxOp; result?: string };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          continue;
        }
        if (msg.t === 'call' && msg.id !== undefined && msg.op) {
          const id = msg.id;
          const op = msg.op;
          void opts.host(op).then(
            (value) => reply(id, { ok: true, value: value ?? null }),
            (e: unknown) => reply(id, { ok: false, error: explain(e) }),
          );
        } else if (msg.t === 'done' && msg.result) {
          let r: SandboxResult;
          try {
            const p = JSON.parse(msg.result) as {
              ok: boolean;
              error?: string | null;
              logs?: string[];
              vars?: Record<string, string>;
            };
            r = {
              ok: p.ok,
              ...(p.error ? { error: p.error } : {}),
              logs: p.logs ?? [],
              vars: p.vars ?? {},
            };
          } catch {
            r = {
              ok: false,
              error: 'The custom code gave an answer FlowTest could not read.',
              logs: [],
              vars: {},
            };
          }
          end(r);
        }
      }
    });
    const reply = (id: number, payload: unknown) => {
      if (settled) return;
      child.stdin.write(`${JSON.stringify({ t: 'res', id, value: JSON.stringify(payload) })}\n`);
    };
    child.stdin.on('error', () => undefined);
    child.stdin.write(`${JSON.stringify({ t: 'start', code: opts.code, inputs: opts.inputs })}\n`);
  });
}

const explain = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return (m.split('\n')[0] ?? m).slice(0, 500);
};

const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string') throw new Error(`${what} must be text.`);
  if (v.length > 2000) throw new Error(`${what} is too long.`);
  return v;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} must be a number.`);
  return v;
};
const opt = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * Answers the sandbox's page requests. Only the methods below exist; arguments are checked and
 * rebuilt (never passed through), results are text, numbers, true/false or lists of text.
 */
export function createPageHost(
  page: Page,
  o: {
    /** How long one page action may wait. */
    timeoutMs: number;
    /** Returns a reason when the address must not be opened. */
    checkUrl?: (url: string) => Promise<string | null>;
    /** Turns a path into a full address. */
    resolveUrl: (url: string) => string;
  },
): PageHost {
  const timeout = o.timeoutMs;
  const exact = (x: unknown) => (opt(x).exact === true ? { exact: true } : {});
  type L = ReturnType<Page['locator']>;
  const build = (root: Page, chain: { m: string; a: unknown[] }[]): L => {
    let cur: Page | L = root;
    for (const { m, a } of chain) {
      const x = cur as Page & L;
      switch (m) {
        case 'locator': {
          const hasText = opt(a[1]).hasText;
          cur = x.locator(
            str(a[0], 'The selector'),
            typeof hasText === 'string' ? { hasText } : {},
          );
          break;
        }
        case 'getByRole': {
          const name = opt(a[1]).name;
          cur = x.getByRole(str(a[0], 'The role') as Parameters<Page['getByRole']>[0], {
            ...(typeof name === 'string' ? { name } : {}),
            ...exact(a[1]),
          });
          break;
        }
        case 'getByText':
          cur = x.getByText(str(a[0], 'The text'), exact(a[1]));
          break;
        case 'getByLabel':
          cur = x.getByLabel(str(a[0], 'The label'), exact(a[1]));
          break;
        case 'getByPlaceholder':
          cur = x.getByPlaceholder(str(a[0], 'The placeholder'), exact(a[1]));
          break;
        case 'getByAltText':
          cur = x.getByAltText(str(a[0], 'The alt text'), exact(a[1]));
          break;
        case 'getByTitle':
          cur = x.getByTitle(str(a[0], 'The title'), exact(a[1]));
          break;
        case 'getByTestId':
          cur = x.getByTestId(str(a[0], 'The test id'));
          break;
        case 'first':
          cur = (cur as L).first();
          break;
        case 'last':
          cur = (cur as L).last();
          break;
        case 'nth':
          cur = (cur as L).nth(num(a[0], 'The position'));
          break;
        case 'filter': {
          const f = opt(a[0]);
          cur = (cur as L).filter({
            ...(typeof f.hasText === 'string' ? { hasText: f.hasText } : {}),
            ...(typeof f.hasNotText === 'string' ? { hasNotText: f.hasNotText } : {}),
          });
          break;
        }
        default:
          throw new Error(`page.${m} is not available in custom code.`);
      }
    }
    return cur as L;
  };

  return async (op) => {
    const a = op.a ?? [];
    if (op.k === 'page') {
      switch (op.m) {
        case 'goto': {
          const url = o.resolveUrl(str(a[0], 'The address'));
          const refused = await o.checkUrl?.(url);
          if (refused) throw new Error(refused);
          await page.goto(url, { timeout });
          return null;
        }
        case 'url':
          return page.url();
        case 'title':
          return page.title();
        case 'reload':
          await page.reload({ timeout });
          return null;
        case 'goBack':
          await page.goBack({ timeout });
          return null;
        case 'goForward':
          await page.goForward({ timeout });
          return null;
        case 'waitForTimeout':
          await page.waitForTimeout(Math.min(Math.max(0, num(a[0], 'The time')), 10_000));
          return null;
        case 'waitForLoadState':
          await page.waitForLoadState('load', { timeout });
          return null;
        case 'content':
          return (await page.content()).slice(0, 20_000);
        default:
          throw new Error(`page.${op.m} is not available in custom code.`);
      }
    }
    if (op.k === 'keyboard') {
      if (op.m === 'press') await page.keyboard.press(str(a[0], 'The key'));
      else if (op.m === 'type') await page.keyboard.type(str(a[0], 'The text'));
      else throw new Error(`keyboard.${op.m} is not available in custom code.`);
      return null;
    }
    if (op.k === 'act') {
      const chain = Array.isArray(op.chain) ? op.chain.slice(0, 20) : [];
      if (!chain.length) throw new Error('Pick an element first, for example page.locator("#id").');
      const el = build(
        page,
        chain.map((c) => ({ m: String(c.m), a: Array.isArray(c.a) ? c.a : [] })),
      );
      const t = { timeout };
      switch (op.m) {
        case 'click':
          await el.click(t);
          return null;
        case 'dblclick':
          await el.dblclick(t);
          return null;
        case 'fill':
          await el.fill(str(a[0], 'The text'), t);
          return null;
        case 'clear':
          await el.clear(t);
          return null;
        case 'press':
          await el.press(str(a[0], 'The key'), t);
          return null;
        case 'check':
          await el.check(t);
          return null;
        case 'uncheck':
          await el.uncheck(t);
          return null;
        case 'hover':
          await el.hover(t);
          return null;
        case 'focus':
          await el.focus(t);
          return null;
        case 'scrollIntoViewIfNeeded':
          await el.scrollIntoViewIfNeeded(t);
          return null;
        case 'selectOption': {
          const v = a[0];
          const label = typeof v === 'string' ? v : opt(v).label;
          await el.selectOption({ label: str(label, 'The option') }, t);
          return null;
        }
        case 'waitFor':
          await el.waitFor({ ...t, state: 'visible' });
          return null;
        case 'textContent':
          return (await el.textContent(t))?.slice(0, 20_000) ?? null;
        case 'innerText':
          return (await el.innerText(t)).slice(0, 20_000);
        case 'innerHTML':
          return (await el.innerHTML(t)).slice(0, 20_000);
        case 'inputValue':
          return el.inputValue(t);
        case 'getAttribute':
          return el.getAttribute(str(a[0], 'The attribute name'), t);
        case 'isVisible':
          return el.isVisible();
        case 'isChecked':
          return el.isChecked(t);
        case 'isEnabled':
          return el.isEnabled(t);
        case 'isDisabled':
          return el.isDisabled(t);
        case 'isEditable':
          return el.isEditable(t);
        case 'count':
          return el.count();
        case 'allInnerTexts':
          return (await el.allInnerTexts()).slice(0, 200).map((s) => s.slice(0, 500));
        case 'allTextContents':
          return (await el.allTextContents()).slice(0, 200).map((s) => s.slice(0, 500));
        default:
          throw new Error(`The element action ${op.m} is not available in custom code.`);
      }
    }
    throw new Error('That request is not available in custom code.');
  };
}
