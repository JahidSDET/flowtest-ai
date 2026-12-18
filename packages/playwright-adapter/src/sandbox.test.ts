import { describe, expect, it } from 'vitest';
import { checkCustomCode, runInSandbox, type PageHost } from './sandbox.js';

/** The page is faked: the point here is what the sandbox lets code do, and that hostile code gets nowhere. */
const calls: unknown[] = [];
const host: PageHost = async (op) => {
  calls.push(op);
  if (op.m === 'url') return 'https://example.test/';
  if (op.m === 'innerText') return 'Total: 42';
  return null;
};
const run = (code: string, timeoutMs = 8000, inputs: Record<string, string> = { a: '1' }) =>
  runInSandbox({ code, inputs, host, timeoutMs });

describe('custom code sandbox: normal use', () => {
  it('gives the code its inputs, a page, and helpers', async () => {
    const r = await run(`
      const total = await page.locator('#total').innerText();
      expect(total).toContain('42');
      log('input is', inputs.a);
      setVariable('total', total);
      await sleep(1);
    `);
    expect(r).toMatchObject({ ok: true, logs: ['input is 1'], vars: { total: 'Total: 42' } });
  });

  it('turns a thrown error, fail() and a failed assert into a failed step with the message', async () => {
    expect(await run('fail("price is wrong")')).toMatchObject({
      ok: false,
      error: 'price is wrong',
    });
    expect(await run('assert(1 === 2, "math broke")')).toMatchObject({
      ok: false,
      error: 'math broke',
    });
    expect(await run('throw new Error("boom")')).toMatchObject({ ok: false, error: 'boom' });
    expect(await run('expect("a").toBe("b")')).toMatchObject({ ok: false });
  });

  it('fails a check that returns false', async () => {
    expect(await run('return false')).toMatchObject({
      ok: false,
      error: 'The check returned false.',
    });
    expect(await run('return true')).toMatchObject({ ok: true });
  });
});

describe('custom code sandbox: hostile code gets nowhere', () => {
  const escapes: [string, string][] = [
    ['process', 'process.env'],
    ['require', 'require("fs").readFileSync("/etc/passwd")'],
    ['dynamic import', 'await import("node:fs")'],
    ['this.constructor', 'return this.constructor.constructor("return process")()'],
    ['page.constructor', 'return page.constructor.constructor("return process")()'],
    ['function constructor', 'return (() => {}).constructor("return process.env")()'],
    [
      'async function constructor',
      'const F = (async () => {}).constructor; return F("return 1")()',
    ],
    ['eval', 'return eval("1+1")'],
    ['indirect eval', 'return (0, eval)("process")'],
    ['globalThis', 'return typeof globalThis.process'],
    ['setTimeout', 'setTimeout(() => {}, 1)'],
    ['fetch', 'await fetch("http://127.0.0.1:1/")'],
    ['WebAssembly', 'new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]))'],
    ['bridge leak', 'return String(typeof bridge)'],
    ['arguments.callee', 'return arguments.callee.caller'],
  ];
  for (const [name, code] of escapes) {
    it(`blocks ${name}`, async () => {
      const r = await run(code);
      // Either it fails, or (for harmless typeof probes) it must not return anything from the host.
      if (r.ok) expect(JSON.stringify(r)).not.toMatch(/root:|PATH|DATABASE/);
      else expect(r.error).toBeTruthy();
      expect(JSON.stringify(r)).not.toMatch(/root:x|DATABASE_URL|ENCRYPTION_KEY/);
    });
  }

  it('keeps the host environment out (no variables are inherited)', async () => {
    process.env.FLOWTEST_SECRET_PROBE = 'super-secret';
    const r = await run('return typeof process === "undefined"');
    expect(JSON.stringify(r)).not.toContain('super-secret');
    delete process.env.FLOWTEST_SECRET_PROBE;
  });

  it('stops an endless loop at the time limit', async () => {
    const started = Date.now();
    const r = await run('while (true) {}', 1500);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/more than 2 seconds|seconds and was stopped/);
    expect(Date.now() - started).toBeLessThan(6000);
  });

  it('stops an endless loop after an await too', async () => {
    const r = await run('await sleep(1); for (;;) {}', 1500);
    expect(r.ok).toBe(false);
  });

  it('stops a memory bomb', async () => {
    const r = await run('const a = []; while (true) a.push(new Array(1e6).fill(1));', 15000);
    expect(r.ok).toBe(false);
  }, 20000);

  it('caps page calls', async () => {
    const r = await run('for (let i = 0; i < 5000; i++) await page.title();', 20000);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/page calls/);
  }, 25000);

  it('only offers the allow-listed page methods', async () => {
    expect((await run('await page.evaluate(() => 1)')).ok).toBe(false);
    expect((await run('await page.context().cookies()')).ok).toBe(false);
    expect((await run('await page.locator("a").evaluate(e => e.remove())')).ok).toBe(false);
    expect((await run('await page.route("**", r => r.abort())')).ok).toBe(false);
  });

  it('cannot change what the page object does for later calls', async () => {
    const r = await run(
      'page.title = () => "x"; page.extra = 1; return await page.title() === "x"',
    );
    expect(r.ok).toBe(false);
  });

  it('limits what a step can save and log', async () => {
    const r = await run(
      'for (let i = 0; i < 100; i++) log("x".repeat(2000)); setVariable("a", "y".repeat(9999));',
    );
    expect(r.logs.length).toBeLessThanOrEqual(50);
    expect(Math.max(...r.logs.map((l) => l.length))).toBeLessThanOrEqual(500);
    expect((r.vars.a ?? '').length).toBeLessThanOrEqual(2000);
    const many = await run('for (let i = 0; i < 40; i++) setVariable("v" + i, i);');
    expect(many.ok).toBe(false);
  });
});

describe('checkCustomCode', () => {
  it('accepts the starting templates', async () => {
    const { CUSTOM_STEP_TEMPLATE, CUSTOM_CHECK_TEMPLATE } = await import('@flowtest/test-format');
    expect(checkCustomCode(CUSTOM_STEP_TEMPLATE)).toEqual([]);
    expect(checkCustomCode(CUSTOM_CHECK_TEMPLATE)).toEqual([]);
  });

  it('reports a syntax error with the line of the person’s own code', () => {
    const problems = checkCustomCode('const a = 1;\nconst b = (2;\nlog(a)');
    expect(problems).toHaveLength(1);
    expect(problems[0]!.line).toBe(2);
    expect(problems[0]!.message).toMatch(/bracket|quote|comma/);
  });

  it('refuses names the sandbox does not offer, with the line and a reason', () => {
    const problems = checkCustomCode('log("ok");\nconst fs = require("fs");\nprocess.exit(1);');
    expect(problems.map((p) => p.line)).toEqual([2, 2, 3]);
    expect(problems[0]!.message).toMatch(/"fs"|"require"/);
    expect(checkCustomCode('await import("x")')[0]!.message).toMatch(/import/);
    expect(checkCustomCode('x.constructor.constructor("return 1")')[0]!.message).toMatch(
      /break out/,
    );
    expect(checkCustomCode('x["constructor"]')[0]!.message).toMatch(/break out/);
    expect(checkCustomCode('setTimeout(() => 1, 5)')[0]!.message).toMatch(/sleep/);
  });

  it('is not fooled by banned words in text, comments or property names', () => {
    expect(
      checkCustomCode(
        '// uses process and fetch\nlog("the process worked, then fetch");\nconst o = { size: 1 };\nlog(page.fs, o.size, `${inputs.a} process`);',
      ),
    ).toEqual([]);
  });

  it('flags code inside a template expression', () => {
    expect(checkCustomCode('log(`${process.env.X}`)')[0]!.message).toMatch(/process/);
  });

  it('asks for code, and refuses very long code', () => {
    expect(checkCustomCode('   ')[0]!.message).toMatch(/Write the code/);
    expect(
      checkCustomCode(`log("a");\n${'// x\n'.repeat(3000)}`).some((p) =>
        /longer than/.test(p.message),
      ),
    ).toBe(true);
  });
});
