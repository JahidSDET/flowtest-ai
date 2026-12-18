/**
 * The program the sandbox runs. It is plain JavaScript, passed to a separate Node process with `node -e`,
 * so it is not part of the worker. That process has
 *   - no environment variables, no files (Node's permission model), no child processes, no worker threads;
 *   - a small memory limit, and it is killed when the time limit passes;
 *   - code generation from text switched off inside the context (no eval, no new Function);
 *   - a context that holds only the objects built below, which reach the page through JSON messages.
 * The page is never handed over: every call is a message the worker checks against a short allow-list.
 *
 * Keep this free of backticks and dollar-brace sequences: it is one template-free string.
 */
export const SANDBOX_SOURCE = String.raw`
'use strict';
const vm = require('node:vm');
const MAX_RESULT = 20000;
let nextId = 1;
const pending = new Map();
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
// Resolves with a JSON string, never throws, so nothing from this realm reaches the sandboxed code.
const bridge = (opJson) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    send({ t: 'call', id, op: JSON.parse(opJson) });
  });

const BOOT = '(function (bridge, inputs) {' +
'"use strict";' +
'const MAX_CALLS = 1500; let calls = 0;' +
'const logs = []; const vars = {};' +
'const call = async (op) => {' +
'  if (++calls > MAX_CALLS) throw new Error("This step made more than " + MAX_CALLS + " page calls. Simplify it.");' +
'  const r = JSON.parse(await bridge(JSON.stringify(op)));' +
'  if (!r.ok) throw new Error(r.error);' +
'  return r.value;' +
'};' +
'const BUILD = ["locator","getByRole","getByText","getByLabel","getByPlaceholder","getByTestId","getByAltText","getByTitle","first","last","nth","filter"];' +
'const ACT = ["click","dblclick","fill","clear","press","check","uncheck","hover","focus","selectOption","textContent","innerText","innerHTML","inputValue","isVisible","isChecked","isEnabled","isDisabled","isEditable","count","getAttribute","waitFor","allInnerTexts","allTextContents","scrollIntoViewIfNeeded"];' +
'const makeLoc = (chain) => {' +
'  const o = {};' +
'  for (const m of BUILD) o[m] = (...a) => makeLoc(chain.concat([{ m: m, a: a }]));' +
'  for (const m of ACT) o[m] = (...a) => call({ k: "act", chain: chain, m: m, a: a });' +
'  return Object.freeze(o);' +
'};' +
'const page = {};' +
'for (const m of BUILD) page[m] = (...a) => makeLoc([{ m: m, a: a }]);' +
'for (const m of ["goto","url","title","reload","goBack","goForward","waitForTimeout","waitForLoadState","content"]) page[m] = (...a) => call({ k: "page", m: m, a: a });' +
'page.keyboard = Object.freeze({ press: (...a) => call({ k: "keyboard", m: "press", a: a }), type: (...a) => call({ k: "keyboard", m: "type", a: a }) });' +
'Object.freeze(page.keyboard); Object.freeze(page);' +
'const fail = (message) => { throw new Error(String(message === undefined ? "The step failed." : message)); };' +
'const assert = (cond, message) => { if (!cond) fail(message === undefined ? "A check in the code failed." : message); };' +
'const show = (v) => { try { return typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v); } catch (e) { return String(v); } };' +
'const make = (actual, negate) => {' +
'  const t = (ok, text) => { if (negate ? ok : !ok) fail("Expected " + show(actual) + (negate ? " not " : " ") + text + "."); };' +
'  const m = {' +
'    toBe: (x) => t(Object.is(actual, x), "to be " + show(x)),' +
'    toEqual: (x) => t(show(actual) === show(x), "to equal " + show(x)),' +
'    toContain: (x) => t(actual != null && typeof actual.includes === "function" && actual.includes(x), "to contain " + show(x)),' +
'    toMatch: (re) => t(typeof actual === "string" && new RegExp(re).test(actual), "to match " + String(re)),' +
'    toBeTruthy: () => t(!!actual, "to be truthy"),' +
'    toBeFalsy: () => t(!actual, "to be falsy"),' +
'    toBeGreaterThan: (x) => t(actual > x, "to be greater than " + show(x)),' +
'    toBeLessThan: (x) => t(actual < x, "to be less than " + show(x)),' +
'    toHaveLength: (x) => t(actual != null && actual.length === x, "to have length " + show(x))' +
'  };' +
'  return m;' +
'};' +
'const expect = (actual) => { const e = make(actual, false); e.not = make(actual, true); return e; };' +
'const log = (...a) => { if (logs.length < 50) logs.push(a.map((x) => typeof x === "string" ? x : show(x)).join(" ").slice(0, 500)); };' +
'const sleep = (ms) => call({ k: "page", m: "waitForTimeout", a: [Math.min(Number(ms) || 0, 10000)] });' +
'const setVariable = (name, value) => {' +
'  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name))) fail("setVariable: use letters, numbers and underscores for the name.");' +
'  if (Object.keys(vars).length >= 20 && !(name in vars)) fail("A step may save at most 20 values.");' +
'  vars[name] = String(value === undefined ? "" : value).slice(0, 2000);' +
'};' +
'const globals = Object.freeze({ page: page, inputs: Object.freeze(Object.assign({}, inputs)), assert: assert, fail: fail, expect: expect, log: log, sleep: sleep, setVariable: setVariable });' +
'return async function run(fn) {' +
'  try {' +
'    const r = await fn(globals.page, globals.inputs, globals);' +
'    return JSON.stringify({ ok: r !== false, returned: r === false ? false : null, error: r === false ? "The check returned false." : null, logs: logs, vars: vars });' +
'  } catch (e) {' +
'    let msg = "The step failed.";' +
'    try { msg = String((e && e.message) || e).slice(0, 2000); } catch (e2) {}' +
'    return JSON.stringify({ ok: false, error: msg, logs: logs, vars: vars });' +
'  }' +
'};' +
'})';

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl);
    buffer = buffer.slice(nl + 1);
    if (line) handle(JSON.parse(line));
  }
});

function finish(result) {
  process.stdout.write(JSON.stringify({ t: 'done', result: result.slice(0, MAX_RESULT) }) + '\n', () => process.exit(0));
}

async function start(msg) {
  try {
    const context = vm.createContext(Object.create(null), {
      codeGeneration: { strings: false, wasm: false },
    });
    const setup = new vm.Script(BOOT, { filename: 'sandbox-boot' }).runInContext(context);
    const run = setup(bridge, msg.inputs);
    const wrapped = '(async function (page, inputs, helpers) {\n"use strict";\nconst { assert, fail, expect, log, sleep, setVariable } = helpers;\n' + msg.code + '\n})';
    // lineOffset -3: the wrapper takes three lines, so errors count lines of the person's own code.
    const fn = new vm.Script(wrapped, { filename: 'custom-code', lineOffset: -3 }).runInContext(context);
    finish(await run(fn));
  } catch (e) {
    finish(JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 2000), logs: [], vars: {} }));
  }
}

function handle(msg) {
  if (msg.t === 'start') void start(msg);
  else if (msg.t === 'res') {
    const resolve = pending.get(msg.id);
    pending.delete(msg.id);
    if (resolve) resolve(String(msg.value));
  }
}
`;
