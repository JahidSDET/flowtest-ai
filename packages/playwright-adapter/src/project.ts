import {
  DEFAULT_TEST_ID_ATTRIBUTE,
  hasRandomToken,
  isTouchStep,
  stepGroupsUsed,
  type Step,
} from '@flowtest/test-format';
import { DEFAULT_PHONE, locatorExpr, stepCode, type StepContext } from './steps.js';
import { TOUCH_SOURCE } from './touch-source.js';
import { comment, expr, identifier, lit, slugify, unique } from './text.js';
import type { Target } from '@flowtest/test-format';
import {
  ExportError,
  type ExportAdapter,
  type ExportDataTable,
  type ExportedFile,
  type ExportInput,
  type ExportTest,
} from './types.js';

/** The one Playwright version every FlowTest release exports. Upgrading Playwright means changing this and the golden files. */
export const PLAYWRIGHT_VERSION = '1.63.0';
const FAKER_VERSION = '^10.6.0';

const indent = (lines: string[], n: number) => lines.map((l) => (l ? ' '.repeat(n) + l : l));
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const key = (k: string) => (IDENT.test(k) ? k : lit(k));

function checkGroups(input: ExportInput) {
  const byId = new Map(input.stepGroups.map((g) => [g.id, g]));
  for (const t of input.tests) {
    for (const id of stepGroupsUsed(t.definition.steps)) {
      if (!byId.has(id))
        throw new ExportError(
          `"${t.name}" uses a test step group that no longer exists. Open the test, replace or remove that step, and export again.`,
        );
    }
  }
  for (const g of input.stepGroups) {
    for (const id of stepGroupsUsed(g.steps)) {
      if (!byId.has(id))
        throw new ExportError(
          `The test step group "${g.name}" uses a test step group that no longer exists. Fix it and export again.`,
        );
    }
  }
  // A group that runs itself, directly or through other groups, can never finish.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id)) return;
    const g = byId.get(id)!;
    if (visiting.has(id))
      throw new ExportError(
        `The test step group "${g.name}" runs itself, directly or through other groups. Remove that step and export again.`,
      );
    visiting.add(id);
    for (const next of stepGroupsUsed(g.steps)) visit(next);
    visiting.delete(id);
    done.add(id);
  };
  for (const g of input.stepGroups) visit(g.id);
}

function checkTable(t: ExportTest) {
  if (t.definition.dataTableId && !t.dataTable)
    throw new ExportError(
      `"${t.name}" uses a data table that no longer exists. Open the test, choose another table or none, and export again.`,
    );
  if (t.dataTable && t.dataTable.rows.length === 0)
    throw new ExportError(
      `The data table "${t.dataTable.name}" has no rows, so "${t.name}" would not run at all. Add a row and export again.`,
    );
}

const RANDOM_HELPERS = [
  '/** Random test data. Names and addresses are realistic; emails end in example.test and never reach a real inbox. */',
  'export interface RandomOptions {',
  '  length?: number;',
  '  min?: number;',
  '  max?: number;',
  '  daysFrom?: number;',
  '  daysTo?: number;',
  '  domain?: string;',
  '}',
  "const ascii = (s: string) => s.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toLowerCase();",
  'export const random = {',
  '  firstName: (_o: RandomOptions = {}) => faker.person.firstName(),',
  '  lastName: (_o: RandomOptions = {}) => faker.person.lastName(),',
  '  fullName: (_o: RandomOptions = {}) => `${faker.person.firstName()} ${faker.person.lastName()}`,',
  '  username: (_o: RandomOptions = {}) =>',
  "    `${ascii(faker.person.firstName())}${faker.helpers.arrayElement(['_', '.', ''])}${ascii(faker.person.lastName())}${faker.string.numeric(3)}`,",
  '  email: (o: RandomOptions = {}) =>',
  "    `${ascii(faker.person.firstName())}.${ascii(faker.person.lastName())}.${faker.string.alphanumeric({ length: 5, casing: 'lower' })}@${o.domain ?? 'example.test'}`,",
  '  password: (o: RandomOptions = {}) => {',
  '    const pick = (set: string) => faker.helpers.arrayElement([...set]);',
  "    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+?'];",
  '    const chars = sets.map(pick);',
  "    while (chars.length < (o.length ?? 12)) chars.push(pick(sets.join('')));",
  "    return faker.helpers.shuffle(chars).join('');",
  '  },',
  '  // 555-01xx numbers are reserved for fiction, so they never ring a real phone.',
  '  phone: (_o: RandomOptions = {}) => `202-555-01${faker.string.numeric(2)}`,',
  '  address: (_o: RandomOptions = {}) =>',
  '    `${faker.location.streetAddress()}, ${faker.location.city()}, ${faker.location.state({ abbreviated: true })} ${faker.location.zipCode()}`,',
  '  company: (_o: RandomOptions = {}) => faker.company.name(),',
  '  uuid: (_o: RandomOptions = {}) => faker.string.uuid(),',
  '  number: (o: RandomOptions = {}) => String(faker.number.int({ min: o.min ?? 1, max: o.max ?? 100000 })),',
  '  date: (o: RandomOptions = {}) =>',
  '    new Date(Date.now() + faker.number.int({ min: o.daysFrom ?? -365, max: o.daysTo ?? 365 }) * 86400000).toISOString().slice(0, 10),',
  '  timestamp: (_o: RandomOptions = {}) => String(Date.now()),',
  "  text: (o: RandomOptions = {}) => faker.string.alphanumeric({ length: o.length ?? 10, casing: 'lower' }),",
  '};',
];

/** True when any test, step group or data table uses random values. */
function usesRandom(input: ExportInput): boolean {
  const all = JSON.stringify([
    input.tests.map((t) => [t.definition, t.dataTable?.rows]),
    input.stepGroups.map((g) => g.steps),
  ]);
  return (
    all.includes('"generateValue"') || all.includes('{{random.') || all.includes('{{timestamp')
  );
}

const API_HELPERS = [
  '',
  '/** The last API response seen on each page, so a check can look at the request before it. */',
  'export interface ApiResult {',
  '  status: number;',
  '  headers: Record<string, string>;',
  '  text: string;',
  '  ms: number;',
  '}',
  'const lastResponse = new WeakMap<Page, ApiResult>();',
  '',
  'export interface ApiRequest {',
  "  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';",
  '  url: string;',
  '  timeoutMs?: number;',
  '  followRedirects?: boolean;',
  '  headers?: Record<string, string>;',
  '  query?: Record<string, string>;',
  "  body?: { kind: 'json' | 'text' | 'form'; content: string };",
  '  auth?:',
  "    | { kind: 'bearer'; token: string }",
  "    | { kind: 'basic'; username: string; password: string }",
  "    | { kind: 'apiKey'; name: string; value: string; in: 'header' | 'query' };",
  '}',
  '',
  '/** Sends an API request. A path such as /users starts from the address of the site under test. */',
  'export async function sendApi(page: Page, req: ApiRequest): Promise<ApiResult> {',
  '  const url = new URL(req.url, baseUrl);',
  '  const headers: Record<string, string> = { ...req.headers };',
  '  for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.append(k, v);',
  "  if (req.auth?.kind === 'bearer') headers.authorization = `Bearer ${req.auth.token}`;",
  "  if (req.auth?.kind === 'basic') {",
  "    const pair = Buffer.from(`${req.auth.username}:${req.auth.password}`).toString('base64');",
  '    headers.authorization = `Basic ${pair}`;',
  '  }',
  "  if (req.auth?.kind === 'apiKey') {",
  "    if (req.auth.in === 'query') url.searchParams.set(req.auth.name, req.auth.value);",
  '    else headers[req.auth.name] = req.auth.value;',
  '  }',
  "  const hasBody = req.body !== undefined && req.method !== 'GET' && req.method !== 'HEAD';",
  '  let data: string | undefined;',
  '  if (hasBody && req.body) {',
  "    if (req.body.kind === 'form') {",
  '      const form = new URLSearchParams();',
  '      for (const line of req.body.content.split(/\\r?\\n/)) {',
  "        const i = line.indexOf('=');",
  '        if (line.trim() && i > 0) form.append(line.slice(0, i).trim(), line.slice(i + 1));',
  '      }',
  '      data = form.toString();',
  "      headers['content-type'] ??= 'application/x-www-form-urlencoded';",
  '    } else {',
  '      data = req.body.content;',
  "      headers['content-type'] ??= req.body.kind === 'json' ? 'application/json' : 'text/plain';",
  '    }',
  '  }',
  '  const started = Date.now();',
  '  const res = await page.request.fetch(url.toString(), {',
  '    method: req.method,',
  '    headers,',
  '    ...(data !== undefined ? { data } : {}),',
  '    ...(req.timeoutMs ? { timeout: req.timeoutMs } : {}),',
  '    ...(req.followRedirects === false ? { maxRedirects: 0 } : {}),',
  '  });',
  '  const result: ApiResult = {',
  '    status: res.status(),',
  '    headers: res.headers(),',
  '    text: await res.text(),',
  '    ms: Date.now() - started,',
  '  };',
  '  lastResponse.set(page, result);',
  '  return result;',
  '}',
  '',
  '/** Reads a value from JSON with a path such as $.data.items[0].id. A * (items[*].id) gives a list. */',
  'export function jsonPath(text: string, path: string): unknown {',
  "  const tokens = path.replace(/^\\$/, '').match(/\\*|[^.[\\]'\\\"*]+/g) ?? [];",
  '  let level: unknown[] = [JSON.parse(text)];',
  '  let wild = false;',
  '  for (const t of tokens) {',
  '    const next: unknown[] = [];',
  '    for (const cur of level) {',
  "      if (cur === null || typeof cur !== 'object') continue;",
  "      if (t === '*') {",
  '        wild = true;',
  '        next.push(...(Array.isArray(cur) ? cur : Object.values(cur)));',
  '      } else if (Object.prototype.hasOwnProperty.call(cur, t)) next.push((cur as Record<string, unknown>)[t]);',
  '    }',
  '    level = next;',
  '  }',
  '  return wild ? (level.length ? level : undefined) : level[0];',
  '}',
  '',
  'function last(page: Page): ApiResult {',
  '  const r = lastResponse.get(page);',
  "  if (!r) throw new Error('Send an API request before checking or saving its response.');",
  '  return r;',
  '}',
  '',
  '/** A value from the last response, to keep in a variable for later steps. */',
  "export function savedApiValue(page: Page, from: 'jsonPath' | 'header' | 'status', path: string): string {",
  '  const r = last(page);',
  "  if (from === 'status') return String(r.status);",
  "  const value = from === 'header' ? r.headers[path.toLowerCase()] : jsonPath(r.text, path);",
  '  if (value === undefined) throw new Error(`The response has nothing at ${path}.`);',
  "  return typeof value === 'string' ? value : JSON.stringify(value);",
  '}',
  '',
  '/** Checks the last response. */',
  'export async function checkApi(',
  '  page: Page,',
  '  c: {',
  "    check: 'status' | 'header' | 'jsonPath' | 'responseTime';",
  '    path: string;',
  "    compare: 'equals' | 'contains' | 'exists' | 'lessThan' | 'notEquals' | 'notExists' | 'greaterThan' | 'matches' | 'lengthEquals' | 'oneOf' | 'jsonSchema' | 'inRange' | 'isType' | 'lengthAtLeast' | 'lengthAtMost' | 'everyHas';",
  '    expected: string;',
  '  },',
  '): Promise<void> {',
  '  const r = last(page);',
  '  const value: unknown =',
  "    c.check === 'status'",
  '      ? r.status',
  "      : c.check === 'responseTime'",
  '        ? r.ms',
  "        : c.check === 'header'",
  '          ? r.headers[c.path.toLowerCase()]',
  '          : jsonPath(r.text, c.path);',
  "  const many = c.check === 'jsonPath' && c.path.includes('*') && Array.isArray(value);",
  '  const values: unknown[] = many ? (value as unknown[]) : [value];',
  "  const asText = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x));",
  '  const where = `${c.check} ${c.path}`;',
  "  if (c.compare === 'exists') expect(value, `${where} should exist`).not.toBeUndefined();",
  "  else if (c.compare === 'notExists') expect(value, `${where} should not exist`).toBeUndefined();",
  "  else if (c.compare === 'notEquals') for (const x of values) expect(asText(x)).not.toBe(c.expected);",
  "  else if (c.compare === 'contains') for (const x of values) expect(asText(x)).toContain(c.expected);",
  "  else if (c.compare === 'lessThan') for (const x of values) expect(Number(x)).toBeLessThan(Number(c.expected));",
  "  else if (c.compare === 'greaterThan') for (const x of values) expect(Number(x)).toBeGreaterThan(Number(c.expected));",
  "  else if (c.compare === 'matches') for (const x of values) expect(asText(x)).toMatch(new RegExp(c.expected));",
  "  else if (c.compare === 'lengthEquals') expect((value as { length: number }).length, `${where} length`).toBe(Number(c.expected));",
  "  else if (c.compare === 'lengthAtLeast') expect((value as { length: number }).length, `${where} length`).toBeGreaterThanOrEqual(Number(c.expected));",
  "  else if (c.compare === 'lengthAtMost') expect((value as { length: number }).length, `${where} length`).toBeLessThanOrEqual(Number(c.expected));",
  "  else if (c.compare === 'inRange') {",
  '    const x = /^([1-9])xx$/i.exec(c.expected.trim());',
  '    const m = /^(-?[0-9.]+)\\s*(?:-|\\.\\.|to)\\s*(-?[0-9.]+)$/.exec(c.expected.trim());',
  '    const lo = x ? Number(x[1]) * 100 : Number(m?.[1]);',
  '    const hi = x ? Number(x[1]) * 100 + 99 : Number(m?.[2]);',
  '    for (const v of values) { expect(Number(v), `${where} should be at least ${lo}`).toBeGreaterThanOrEqual(lo); expect(Number(v), `${where} should be at most ${hi}`).toBeLessThanOrEqual(hi); }',
  "  } else if (c.compare === 'isType') {",
  '    const want = c.expected.trim().toLowerCase();',
  "    const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);",
  "    for (const v of values) expect(want === 'number' ? typeof v : kind(v), `${where} type`).toBe(want === 'number' ? 'number' : want);",
  "  } else if (c.compare === 'everyHas') {",
  '    for (const item of value as Record<string, unknown>[]) expect(item, `${where} items should have ${c.expected}`).toHaveProperty(c.expected.trim());',
  '  }',
  "  else if (c.compare === 'oneOf') for (const x of values) expect(c.expected.split(',').map((o) => o.trim())).toContain(asText(x));",
  "  else if (c.compare === 'jsonSchema') {",
  '    const validate = new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(c.expected));',
  '    expect(validate(value), `${where} fits the JSON Schema: ${JSON.stringify(validate.errors)}`).toBe(true);',
  '  } else for (const x of values) expect(asText(x)).toBe(c.expected);',
  '}',
];

const headerEnvName = (name: string) => `HEADER_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
const hasEnvHeaders = (input: ExportInput) =>
  (input.requestHeaders ?? []).some((h) => h.action === 'set');
const testHeaders = (t: ExportTest) => (t.definition.headers ?? []).filter((h) => h.enabled);
const hasHeaders = (input: ExportInput) =>
  (input.requestHeaders ?? []).some((h) => h.action === 'set') ||
  input.tests.some((t) => testHeaders(t).length > 0);

function headerHelpers(input: ExportInput): string[] {
  const set = (input.requestHeaders ?? []).filter((h) => h.action === 'set');
  return [
    '/** Request headers set by the FlowTest environment. Secret values are read from HEADER_<NAME> in .env. */',
    'export const requestHeaders: Record<string, string> = {',
    ...set.map(
      (h) =>
        `  ${lit(h.name)}: ${h.value === null ? `process.env[${lit(headerEnvName(h.name))}] ?? ''` : lit(h.value)},`,
    ),
    '};',
    '',
    "/** The environment headers with a test's own changes on top: a text sets or replaces a header, null removes it. */",
    'export function headersWith(',
    '  changes: Record<string, string | null>,',
    '  vars: Vars = baseVars(),',
    '): Record<string, string> {',
    '  const out: Record<string, string> = { ...requestHeaders };',
    '  for (const [name, value] of Object.entries(changes)) {',
    '    const existing = Object.keys(out).find((k) => k.toLowerCase() === name.toLowerCase());',
    '    if (existing) delete out[existing];',
    '    if (value !== null) {',
    '      out[name] = value.replace(/\\{\\{\\s*(\\w+)\\s*\\}\\}/g, (whole, n: string) => vars[n] ?? whole);',
    '    }',
    '  }',
    '  return out;',
    '}',
  ];
}

/** .env lines for the secret header values (the environment's own, if set). */
function headerSecretLines(input: ExportInput): string[] {
  const names = (input.requestHeaders ?? [])
    .filter((h) => h.action === 'set' && h.value === null)
    .map((h) => headerEnvName(h.name));
  return names.length ? ['# Secret request header values.', ...names.map((n) => `${n}=`)] : [];
}

function usesApi(input: ExportInput): boolean {
  const api = (steps: Step[]) =>
    steps.some((s) => s.type === 'apiToken' || s.type === 'apiRequest' || s.type === 'apiAssert');
  return (
    input.tests.some((t) => api(t.definition.steps)) || input.stepGroups.some((g) => api(g.steps))
  );
}

/** The ids of the tests and step groups that use a finger, directly or through a step group. */
function touchUsers(input: ExportInput): Set<string> {
  const found = new Set<string>();
  const uses = (steps: Step[]) =>
    steps.some((s) => isTouchStep(s.type)) || stepGroupsUsed(steps).some((id) => found.has(id));
  // Groups can use groups: go round until nothing new turns up.
  for (let before = -1; before !== found.size;) {
    before = found.size;
    for (const g of input.stepGroups) if (uses(g.steps)) found.add(g.id);
  }
  for (const t of input.tests) if (uses(t.definition.steps)) found.add(t.id);
  return found;
}

const TOUCH_NAMES = ['doubleTap', 'longPress', 'rotate', 'swipe'] as const;
function touchImport(code: string, prefix: string): string[] {
  const used = TOUCH_NAMES.filter((n) => code.includes(`await ${n}(`));
  return used.length ? [`import { ${used.join(', ')} } from '${prefix}touch';`] : [];
}

/** Settings that make a test act as a phone. The exported project installs Chromium only. */
const phoneSettings = (phone: string) =>
  `...devices[${lit(phone)}], defaultBrowserType: 'chromium'`;

function supportFile(input: ExportInput): ExportedFile {
  const api = usesApi(input);
  const rand = usesRandom(input);
  const plain = input.variables.filter((v) => !v.isSecret);
  const secrets = input.variables.filter((v) => v.isSecret);
  const lines = [
    '// Shared by every test. Generated by FlowTest; regenerate instead of editing.',
    api
      ? "import { expect, type Page } from '@playwright/test';\nimport { Ajv2020 } from 'ajv/dist/2020.js';"
      : "import type { Page } from '@playwright/test';",
    ...(rand ? ["import { faker } from '@faker-js/faker';"] : []),
    '',
    "export type Role = Parameters<Page['getByRole']>[0];",
    'export type Vars = Record<string, string>;',
    '',
    '/** The address of the site under test. Set BASE_URL to run against another environment. */',
    `export const baseUrl = process.env.BASE_URL ?? ${lit(input.baseUrl)};`,
    '',
    '/** Matches any address that contains this text. */',
    'export function containing(text: string): RegExp {',
    "  return new RegExp(text.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'));",
    '}',
    '',
    '/** A fresh set of variables for one test run. Secrets come from the environment, never from this file. */',
    'export function baseVars(): Vars {',
  ];
  if (secrets.length) {
    lines.push(
      `  const required = [${secrets.map((s) => lit(s.key)).join(', ')}];`,
      '  const missing = required.filter((name) => !process.env[name]);',
      '  if (missing.length > 0) {',
      "    console.warn(`Set these in your .env file before running: ${missing.join(', ')}`);",
      '  }',
    );
  }
  lines.push('  return {', '    baseUrl,');
  for (const v of plain) {
    if (v.key === 'baseUrl') continue;
    lines.push(`    ${key(v.key)}: ${lit(v.value ?? '')},`);
  }
  for (const s of secrets) {
    lines.push(`    ${key(s.key)}: process.env[${lit(s.key)}] ?? '',`);
  }
  lines.push('  };', '}', '');
  if (hasHeaders(input)) lines.push(...headerHelpers(input), '');
  if (api) lines.push(...API_HELPERS, '');
  if (rand) lines.push(...RANDOM_HELPERS, '');
  return { path: 'support/flowtest.ts', content: lines.join('\n') };
}

/** Function names for the custom steps and checks, keyed by `id@version`. */
function customFnNames(input: ExportInput): Map<string, string> {
  const taken = new Set<string>();
  return new Map(
    (input.customItems ?? []).map(
      (c) =>
        [`${c.id}@${String(c.version)}`, unique(identifier(c.name, 'custom'), taken, '')] as const,
    ),
  );
}

/** The code of every custom step, as functions with the same names the sandbox offers. */
function customFile(input: ExportInput, names: Map<string, string>): ExportedFile {
  const out = [
    '// Custom steps and checks written in FlowTest. Generated; regenerate instead of editing.',
    "import { expect, type Page } from '@playwright/test';",
    "import type { Vars } from './flowtest';",
    '',
    'const fail = (message?: string): never => {',
    "  throw new Error(message ?? 'The step failed.');",
    '};',
    "const assert = (condition: unknown, message?: string) => { if (!condition) fail(message ?? 'A check in the code failed.'); };",
    'const log = (...args: unknown[]) => console.log(...args);',
    '',
  ];
  for (const c of input.customItems ?? []) {
    const fn = names.get(`${c.id}@${String(c.version)}`)!;
    const defaults = c.inputs
      .map((i) => `${lit(i.name)}: given[${lit(i.name)}] ?? ${lit(i.defaultValue ?? '')}`)
      .join(', ');
    out.push(
      `/** Custom ${c.kind} "${comment(c.name)}", version ${String(c.version)}. */`,
      `export async function ${fn}(page: Page, vars: Vars, given: Record<string, string>) {`,
      `  const inputs: Record<string, string> = { ${defaults} };`,
      '  const sleep = (ms: number) => page.waitForTimeout(Math.min(ms, 10_000));',
      '  const setVariable = (name: string, value: unknown) => { vars[name] = String(value); };',
      '  void [expect, assert, fail, log, sleep, setVariable, inputs];',
      '  const result: unknown = await (async (): Promise<unknown> => {',
      ...indent(c.code.split('\n'), 4),
      '  })();',
      c.kind === 'check'
        ? "  if (result === false) throw new Error('The check returned false.');"
        : '  void result;',
      '}',
      '',
    );
  }
  return { path: 'support/custom-steps.ts', content: out.join('\n') };
}

function customImport(code: string, names: Map<string, string>, prefix: string): string[] {
  const used = [...new Set(names.values())].filter((n) => code.includes(`await ${n}(`)).sort();
  return used.length ? [`import { ${used.join(', ')} } from '${prefix}custom-steps';`] : [];
}

function groupsFile(
  input: ExportInput,
  fnNames: Map<string, string>,
  customNames: Map<string, string>,
  model?: PageModel,
): ExportedFile {
  const names = new Map(input.stepGroups.map((g) => [g.id, g.name]));
  const ctx: StepContext = {
    groupFn: (id) => fnNames.get(id),
    groupName: (id) => names.get(id),
    customFn: (k) => customNames.get(k),
    phone: input.phone,
    ...(model && { elementExpr: model.elementExpr }),
  };
  const allCode = input.stepGroups
    .flatMap((g) => g.steps.flatMap((s) => stepCode(s, ctx)))
    .join('\n');
  const pagesUsed = pageSetup(model, allCode, '../');
  const out = [
    '// Reusable test step groups. Generated by FlowTest; regenerate instead of editing.',
    "import { expect, type Page } from '@playwright/test';",
    ...pagesUsed.imports,
    ...customImport(
      input.stepGroups.flatMap((g) => g.steps.flatMap((s) => stepCode(s, ctx))).join('\n'),
      customNames,
      './',
    ),
    ...touchImport(allCode, './'),
    `import { ${apiImports(allCode)}${allCode.includes('random.') ? 'random, ' : ''}containing, type Role, type Vars } from './flowtest';`,
    '',
  ];
  for (const g of input.stepGroups) {
    const lines = g.steps.flatMap((s: Step) => stepCode(s, ctx));
    out.push(
      `/** ${comment(g.name)} */`,
      `export async function ${fnNames.get(g.id)!}(page: Page, vars: Vars): Promise<Page> {`,
      ...indent(
        [
          ...pageSetup(model, lines.join('\n'), '../').declarations,
          ...lines,
          '// A tab switch inside the group carries on in the steps after it.',
          'return page;',
        ],
        2,
      ),
      '}',
      '',
    );
  }
  return { path: 'support/step-groups.ts', content: out.join('\n') };
}

/** Page classes and the lookup that turns a step target into `loginPage.signInButton`. */
interface PageModel {
  files: ExportedFile[];
  /** Variable, class and file name for each page that has elements. */
  pages: { variable: string; className: string; file: string }[];
  elementExpr: (t: Target) => string | undefined;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const RESERVED_MEMBERS = new Set(['page', 'constructor', 'prototype']);

function pageModel(input: ExportInput): PageModel | undefined {
  if (input.style !== 'pageObjects' || !input.pages?.length) return undefined;
  const classTaken = new Set<string>();
  const fileTaken = new Set<string>();
  const byElement = new Map<string, string>();
  const files: ExportedFile[] = [];
  const pages: PageModel['pages'] = [];
  for (const p of input.pages) {
    if (!p.elements.length) continue;
    const className = unique(`${identifier(p.name, '')}Page`, classTaken, '');
    const variable = lowerFirst(className);
    const file = unique(slugify(p.name, 'page'), fileTaken);
    const memberTaken = new Set<string>();
    const members = p.elements.map((el) => {
      let name = lowerFirst(identifier(el.name, ''));
      if (RESERVED_MEMBERS.has(name) || !IDENT.test(name)) name = `${name || 'element'}Element`;
      name = unique(name, memberTaken, '');
      byElement.set(el.id, `${variable}.${name}`);
      return { name, el };
    });
    const needsRole = members.some((m) => locatorExpr(m.el.target).includes(' as Role'));
    files.push({
      path: `pages/${file}.page.ts`,
      content: [
        `// ${comment(p.name)}: generated by FlowTest. Extend this class in your own file instead of editing it.`,
        "import type { Locator, Page } from '@playwright/test';",
        ...(needsRole ? ["import type { Role } from '../support/flowtest';"] : []),
        '',
        `export class ${className} {`,
        '  constructor(readonly page: Page) {}',
        ...members.flatMap(({ name, el }) => [
          '',
          `  /** ${comment(el.name)} */`,
          `  get ${name}(): Locator {`,
          `    return ${locatorExpr(el.target).replace(/^page\./, 'this.page.')};`,
          '  }',
        ]),
        '}',
        '',
      ].join('\n'),
    });
    pages.push({ variable, className, file });
  }
  return {
    files,
    pages,
    elementExpr: (t) => (t.elementId ? byElement.get(t.elementId) : undefined),
  };
}

/** `const loginPage = new LoginPage(page);` for each page class the code uses, and the import lines for them. */
function pageSetup(model: PageModel | undefined, code: string, up: string) {
  const used = (model?.pages ?? []).filter((p) => code.includes(`${p.variable}.`));
  return {
    imports: used.map((p) => `import { ${p.className} } from '${up}pages/${p.file}.page';`),
    declarations: used.map((p) => `const ${p.variable} = new ${p.className}(page);`),
  };
}

function specFile(
  t: ExportTest,
  depth: number,
  ctx: StepContext,
  fnNames: Map<string, string>,
  customNames: Map<string, string>,
  model?: PageModel,
  /** Set for a test with touch steps in a project that does not use a phone by default. */
  phone?: string,
): string {
  const up = '../'.repeat(depth);
  const used = [...new Set(allGroupIds(t.definition.steps))]
    .map((id) => fnNames.get(id))
    .filter((x): x is string => !!x)
    .sort();
  const table: ExportDataTable | null | undefined = t.dataTable;
  const steps = t.definition.steps.flatMap((s) => stepCode(s, ctx));
  const code = steps.join('\n');
  const pagesUsed = pageSetup(model, code, up);
  const flowtestImports = [
    ...apiNames(code),
    ...(code.includes('random.') || (table && JSON.stringify(table.rows).includes('{{random.'))
      ? ['random']
      : []),
    'baseVars',
    ...(testHeaders(t).length ? ['headersWith'] : []),
    ...(code.includes('containing(') ? ['containing'] : []),
    ...(code.includes(' as Role') ? ['type Role'] : []),
    'type Vars',
  ];
  const header = [
    `// Generated by FlowTest from "${comment(t.name)}" (version ${String(t.version)}). Regenerate instead of editing.`,
    ...(t.description ? [`// ${comment(t.description)}`] : []),
    `import { ${phone ? 'devices, ' : ''}test${code.includes('expect(') ? ', expect' : ''} } from '@playwright/test';`,
    `import { ${flowtestImports.join(', ')} } from '${up}support/flowtest';`,
    ...(used.length ? [`import { ${used.join(', ')} } from '${up}support/step-groups';`] : []),
    ...customImport(code, customNames, `${up}support/`),
    ...touchImport(code, `${up}support/`),
    ...pagesUsed.imports,
    '',
    ...(phone
      ? [
          '// This test uses touch steps, so it runs as a phone.',
          `test.use({ ${phoneSettings(phone)} });`,
          '',
        ]
      : []),
    ...testHeaderLines(t),
  ];
  if (!table) {
    return [
      ...header,
      `test(${lit(t.name)}, async ({ page }) => {`,
      '  const vars: Vars = baseVars();',
      ...indent(pagesUsed.declarations, 2),
      ...indent(steps, 2),
      '});',
      '',
    ].join('\n');
  }
  const cols = table.columns;
  const rows = table.rows.map(
    (r) =>
      `  { ${cols.map((c) => `${key(c)}: ${hasRandomToken(r[c] ?? '') ? expr(r[c]!, false) : lit(r[c] ?? '')}`).join(', ')} },`,
  );
  // Only some rows chosen: keep their numbers from the table in the test titles.
  const numbers = table.rowNumbers;
  return [
    ...header,
    numbers
      ? `// Data table "${comment(table.name)}": the test runs once for each chosen row.`
      : `// Data table "${comment(table.name)}": the test runs once for each row.`,
    'const rows: Vars[] = [',
    ...rows,
    '];',
    ...(numbers ? [`const rowNumbers = [${numbers.join(', ')}];`] : []),
    '',
    'for (const [index, row] of rows.entries()) {',
    `  test(\`${t.name.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')} (row \${${numbers ? 'rowNumbers[index]' : 'index + 1'}})\`, async ({ page }) => {`,
    '    const vars: Vars = { ...baseVars(), ...row };',
    ...indent(pagesUsed.declarations, 4),
    ...indent(steps, 4),
    '  });',
    '}',
    '',
  ].join('\n');
}

/** A test's own header changes, written as a `test.use` that builds on the environment's headers. */
function testHeaderLines(t: ExportTest): string[] {
  const rules = testHeaders(t);
  if (!rules.length) return [];
  return [
    '// Request headers set for this test in FlowTest, on top of the environment headers.',
    'test.use({',
    '  extraHTTPHeaders: headersWith({',
    ...rules.map((h) => `    ${lit(h.name)}: ${h.action === 'remove' ? 'null' : lit(h.value)},`),
    '  }),',
    '});',
    '',
  ];
}

const API_NAMES = ['sendApi', 'savedApiValue', 'checkApi'] as const;
const apiNames = (code: string) => API_NAMES.filter((n) => code.includes(`${n}(`));
const apiImports = (code: string) =>
  apiNames(code)
    .map((n) => `${n}, `)
    .join('');

function allGroupIds(steps: Step[]): string[] {
  return stepGroupsUsed(steps);
}

const PLAYWRIGHT_IMAGE = `mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble`;

function dockerfile(): string {
  return [
    '# Runs the tests with the browsers already installed. Build: docker build -t tests .',
    '# Run:   docker run --rm --env-file .env -v "$PWD/playwright-report:/app/playwright-report" tests',
    `FROM ${PLAYWRIGHT_IMAGE}`,
    'WORKDIR /app',
    'COPY package.json ./',
    'RUN npm install',
    'COPY . .',
    'CMD ["npx", "playwright", "test"]',
    '',
  ].join('\n');
}

function devcontainer(): string {
  return (
    JSON.stringify(
      {
        name: 'Playwright tests',
        image: PLAYWRIGHT_IMAGE,
        postCreateCommand: 'npm install',
        customizations: { vscode: { extensions: ['ms-playwright.playwright'] } },
      },
      null,
      2,
    ) + '\n'
  );
}

/** One example file per FlowTest environment: copy to <name>.env, fill the secrets, run with ENV=<name>. */
function environmentFiles(input: ExportInput, secrets: string[]): ExportedFile[] {
  const taken = new Set<string>();
  return (input.environments ?? []).map((e) => ({
    path: `config/environments/${unique(slugify(e.name, 'environment'), taken)}.env.example`,
    content: [
      `# ${comment(e.name)}. Copy to ${slugify(e.name, 'environment')}.env, fill in the secrets and run with ENV=${slugify(e.name, 'environment')}.`,
      `BASE_URL=${e.baseUrl}`,
      ...secrets.map((s) => `${s}=`),
      '',
    ].join('\n'),
  }));
}

function packageJson(input: ExportInput): string {
  const name = slugify(input.projectName, 'flowtest-tests');
  return (
    JSON.stringify(
      {
        name: `${name}-tests`,
        version: '1.0.0',
        private: true,
        description: `Playwright tests exported from FlowTest (${input.flowtestVersion}).`,
        engines: { node: '>=20' },
        scripts: {
          test: 'playwright test',
          'test:headed': 'playwright test --headed',
          report: 'playwright show-report',
        },
        devDependencies: {
          '@playwright/test': PLAYWRIGHT_VERSION,
          '@types/node': '^22.0.0',
          ...(usesApi(input) ? { ajv: '^8.17.0' } : {}),
          ...(usesRandom(input) ? { '@faker-js/faker': FAKER_VERSION } : {}),
          dotenv: '^16.4.0',
          typescript: '^5.9.0',
        },
      },
      null,
      2,
    ) + '\n'
  );
}

const config = (
  testIdAttribute: string,
  headers: boolean,
  phone?: string,
) => `import dotenv from 'dotenv';
import { defineConfig${phone ? ', devices' : ''} } from '@playwright/test';${
  headers ? "\nimport { requestHeaders } from './support/flowtest';" : ''
}

// Generated by FlowTest. Settings come from .env; set ENV=staging to also read config/environments/staging.env,
// or set BASE_URL to run against another address.
dotenv.config();
if (process.env.ENV) {
  dotenv.config({ path: 'config/environments/' + process.env.ENV + '.env', override: true });
}

export default defineConfig({
  testDir: './tests',
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {${phone ? `\n    ${phoneSettings(phone)},` : ''}
    baseURL: process.env.BASE_URL,${headers ? '\n    extraHTTPHeaders: requestHeaders,' : ''}
    trace: 'on-first-retry',${
      testIdAttribute === 'data-testid'
        ? ''
        : `\n    testIdAttribute: ${JSON.stringify(testIdAttribute)},`
    }
  },
});
`;

const TSCONFIG =
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'CommonJS',
        moduleResolution: 'Node',
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        noEmit: true,
        types: ['node'],
      },
      include: ['**/*.ts'],
    },
    null,
    2,
  ) + '\n';

function readme(input: ExportInput, files: string[], secrets: string[]): string {
  const specs = files.filter((f) => f.startsWith('tests/'));
  return [
    `# ${input.projectName}: Playwright tests`,
    '',
    `Exported from FlowTest ${input.flowtestVersion}. These are plain Playwright tests: they run without FlowTest.`,
    '',
    '## Run them',
    '',
    '```sh',
    'npm install',
    'npx playwright install chromium',
    'cp .env.example .env   # then fill in the values',
    'npm test',
    '```',
    '',
    'To run against another environment, copy its file from `config/environments/` (for example `staging.env.example` to `staging.env`), fill in the secrets and run `ENV=staging npm test`. With Docker, or in VS Code with the Dev Containers extension, no Node or browser install is needed: see `Dockerfile` and `.devcontainer/`.',
    '',
    '## Settings',
    '',
    `- \`BASE_URL\` is the address of the site under test. If you leave it out, tests use ${input.baseUrl}.`,
    ...(secrets.length
      ? [
          `- Secrets are never written into the tests. Put their values in \`.env\`: ${secrets.map((s) => `\`${s}\``).join(', ')}.`,
        ]
      : ['- This project has no secret variables.']),
    '',
    '## What is in here',
    '',
    ...specs.map((s) => `- \`${s}\``),
    '- `support/` holds shared settings and reusable test step groups.',
    '',
    'Every step has a plain-language comment above it. To change a test, edit it in FlowTest and export again; editing these files by hand is not synced back.',
    '',
  ].join('\n');
}

export const playwrightAdapter: ExportAdapter = {
  id: 'playwright',
  generate(input) {
    if (input.tests.length === 0)
      throw new ExportError('There are no tests to export. Add a test or choose another suite.');
    checkGroups(input);
    input.tests.forEach(checkTable);

    const touching = touchUsers(input);
    // A step group called "Swipe" must not take the name of the gesture.
    const fnTaken = new Set<string>(touching.size ? TOUCH_NAMES : []);
    const fnNames = new Map(
      input.stepGroups.map((g) => [g.id, unique(identifier(g.name, 'run'), fnTaken, '')] as const),
    );
    const groupNames = new Map(input.stepGroups.map((g) => [g.id, g.name]));
    const model = pageModel(input);
    const customNames = customFnNames(input);
    const ctx: StepContext = {
      groupFn: (id) => fnNames.get(id),
      groupName: (id) => groupNames.get(id),
      customFn: (k) => customNames.get(k),
      phone: input.phone,
      ...(model && { elementExpr: model.elementExpr }),
    };

    const taken = new Set<string>();
    const files: ExportedFile[] = [];
    for (const t of input.tests) {
      const folder = (t.folder ?? []).map((f) => slugify(f, 'suite'));
      const base = unique([...folder, slugify(t.name, 'test')].join('/'), taken);
      const path = `tests/${base}.spec.ts`;
      const depth = path.split('/').length - 1;
      const phone = !input.phone && touching.has(t.id) ? DEFAULT_PHONE : undefined;
      files.push({ path, content: specFile(t, depth, ctx, fnNames, customNames, model, phone) });
    }
    files.push(supportFile(input));
    if (touching.size) files.push({ path: 'support/touch.ts', content: TOUCH_SOURCE });
    if (input.stepGroups.length) files.push(groupsFile(input, fnNames, customNames, model));
    if (customNames.size) files.push(customFile(input, customNames));
    if (model) files.push(...model.files);

    const secrets = input.variables.filter((v) => v.isSecret).map((v) => v.key);
    const names = files.map((f) => f.path);
    return [
      { path: 'package.json', content: packageJson(input) },
      {
        path: 'playwright.config.ts',
        content: config(
          input.testIdAttribute ?? DEFAULT_TEST_ID_ATTRIBUTE,
          hasEnvHeaders(input),
          input.phone,
        ),
      },
      { path: 'tsconfig.json', content: TSCONFIG },
      {
        path: '.env.example',
        content: [
          '# Copy to .env and fill in. Never commit .env.',
          '# Address of the site under test (optional).',
          `BASE_URL=${input.baseUrl}`,
          ...secrets.map((s) => `${s}=`),
          ...headerSecretLines(input),
          '',
        ].join('\n'),
      },
      {
        path: '.gitignore',
        content:
          'node_modules/\ntest-results/\nplaywright-report/\n.env\nconfig/environments/*.env\n',
      },
      { path: '.nvmrc', content: '22\n' },
      { path: 'Dockerfile', content: dockerfile() },
      { path: '.devcontainer/devcontainer.json', content: devcontainer() },
      ...environmentFiles(input, secrets),
      { path: 'README.md', content: readme(input, names, secrets) },
      ...files,
    ];
  },
};
