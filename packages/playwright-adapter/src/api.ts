import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { Step } from '@flowtest/test-format';

type ApiRequestStep = Extract<Step, { type: 'apiRequest' }>;
type ApiAssertStep = Extract<Step, { type: 'apiAssert' }>;

/** What is kept of a request and its response for the run page. Secrets are already masked. */
export interface ApiRecord {
  request: { method: string; url: string; headers: Record<string, string>; body?: string };
  response?: {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    body: string;
    truncated: boolean;
    /** Size of the answer in bytes, as received (up to the 1 MB that is read). */
    sizeBytes: number;
    /** True when the project is set to keep no response bodies; headers and size are still kept. */
    bodyOmitted?: boolean;
  };
  durationMs: number;
  /** Values this step saved for later steps (secret ones show as ***). */
  saved?: { variable: string; value: string }[];
}

/** The full exchange a later check can look at (the response body is capped at 1 MB). */
export interface ApiExchange {
  record: ApiRecord;
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  durationMs: number;
}

/** How much of a body is kept for the run page. */
const MAX_RECORDED_BODY = 20_000;
const MAX_READ_BYTES = 1_000_000;
const SECRET_HEADERS = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i;

import { expandRandom } from './random.js';
import { patchHeaders, rulesFor, type HeaderRule } from './headers.js';

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const fill = (s: string, vars: Record<string, string>) =>
  expandRandom(
    s.replace(VAR, (whole, name: string) => vars[name] ?? whole),
    vars,
  );

function maskText(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s.length >= 3) out = out.split(s).join('***');
  return out;
}

interface SendOptions {
  baseUrl: string;
  variables: Record<string, string>;
  secrets: string[];
  timeoutMs: number;
  /** The longest a step's own timeout may be, for example the time left in the run. */
  maxTimeoutMs?: number;
  /** Returns null to allow an address or a reason to refuse it. Asked for the first address and every redirect. */
  checkUrl?: (url: string) => Promise<string | null>;
  /** Headers the environment adds or removes on every request; the step's own headers win. */
  headerRules?: readonly HeaderRule[];
  /** False keeps no response body in the record (the project setting). Checks still see it. */
  storeBody?: boolean;
}

/** Sends one API request step. Throws a plain-language error when nothing came back. */
export async function sendApiRequest(
  step: ApiRequestStep,
  opts: SendOptions,
): Promise<ApiExchange> {
  const v = (s: string) => fill(s, opts.variables);
  let url: URL;
  try {
    url = new URL(v(step.url), opts.baseUrl);
  } catch {
    throw new Error(
      `"${maskText(v(step.url), opts.secrets)}" is not a web address. Start it with http:// or https://, or use a path like /users with a base URL set for the environment.`,
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('API steps only use http:// and https:// addresses.');
  for (const q of step.query) url.searchParams.append(v(q.name), v(q.value));
  const headers: Record<string, string> = {};
  // Environment and test header rules are the defaults; whatever the step sets itself wins.
  const fromRules = (address: string) => {
    const r = rulesFor(address, opts.baseUrl, opts.headerRules, opts.variables);
    return r ? patchHeaders({}, r) : {};
  };
  const ruleHeaders = fromRules(url.toString());
  for (const h of step.headers) headers[v(h.name).toLowerCase()] = v(h.value);
  const auth = step.auth;
  if (auth?.kind === 'bearer') headers['authorization'] = `Bearer ${v(auth.token)}`;
  else if (auth?.kind === 'basic')
    headers['authorization'] =
      `Basic ${Buffer.from(`${v(auth.username)}:${v(auth.password)}`).toString('base64')}`;
  else if (auth?.kind === 'apiKey') {
    if (auth.in === 'query') url.searchParams.set(v(auth.name), v(auth.value));
    else headers[v(auth.name).toLowerCase()] = v(auth.value);
  }
  let body: string | undefined;
  if (step.body && step.method !== 'GET' && step.method !== 'HEAD') {
    const content = v(step.body.content);
    if (step.body.kind === 'json') {
      try {
        JSON.parse(content);
      } catch {
        throw new Error(
          'The request body is not valid JSON. Check the commas and quotes, or choose "Text" for the body type.',
        );
      }
      body = content;
      headers['content-type'] ??= 'application/json';
    } else if (step.body.kind === 'form') {
      const form = new URLSearchParams();
      for (const line of content.split(/\r?\n/)) {
        const i = line.indexOf('=');
        if (line.trim() && i > 0) form.append(line.slice(0, i).trim(), line.slice(i + 1));
      }
      body = form.toString();
      headers['content-type'] ??= 'application/x-www-form-urlencoded';
    } else {
      body = content;
      headers['content-type'] ??= 'text/plain';
    }
  }

  const shownHeaders = (h: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(h).map(([k, val]) => [
        k,
        SECRET_HEADERS.test(k) ? '***' : maskText(val, opts.secrets),
      ]),
    );
  const request: ApiRecord['request'] = {
    method: step.method,
    url: maskText(url.toString(), opts.secrets),
    headers: shownHeaders({ ...ruleHeaders, ...headers }),
    ...(body !== undefined
      ? { body: maskText(body, opts.secrets).slice(0, MAX_RECORDED_BODY) }
      : {}),
  };
  const timeoutMs = step.timeoutSeconds
    ? Math.min(step.timeoutSeconds * 1000, opts.maxTimeoutMs ?? Infinity)
    : opts.timeoutMs;
  const started = Date.now();
  let res: Response;
  try {
    // Redirects are followed by hand so every hop can be checked against the address policy.
    let target = url;
    let method: string = step.method;
    let payload = body;
    for (let hop = 0; ; hop++) {
      const refused = await opts.checkUrl?.(target.toString());
      if (refused) throw new Error(refused);
      res = await fetch(target, {
        method,
        headers: { ...fromRules(target.toString()), ...headers },
        ...(payload !== undefined ? { body: payload } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
      });
      const next = res.headers.get('location');
      if (step.followRedirects === false) break;
      if (res.status < 300 || res.status >= 400 || !next) break;
      if (hop >= 5) throw new Error('too many redirects');
      target = new URL(next, target);
      if (target.protocol !== 'http:' && target.protocol !== 'https:')
        throw new Error('the server redirected to an address that is not http or https');
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        payload = undefined;
      }
    }
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    const why = timedOut ? `no answer within ${Math.round(timeoutMs / 1000)} seconds` : reason(e);
    throw new ApiSendError(
      `The request to ${request.url} failed: ${maskText(String(why), opts.secrets)}. Check the address, that the service is running, and that the worker can reach it.`,
      { record: request, durationMs: Date.now() - started },
    );
  }
  const raw = Buffer.from(await res.arrayBuffer());
  const durationMs = Date.now() - started;
  const bodyText = raw.subarray(0, MAX_READ_BYTES).toString('utf8');
  const resHeaders: Record<string, string> = {};
  res.headers.forEach((val, key) => (resHeaders[key] = val));
  const masked = maskText(bodyText, opts.secrets);
  return {
    status: res.status,
    headers: resHeaders,
    bodyText,
    durationMs,
    record: {
      request,
      durationMs,
      response: {
        status: res.status,
        statusText: res.statusText,
        headers: shownHeaders(resHeaders),
        body: opts.storeBody === false ? '' : masked.slice(0, MAX_RECORDED_BODY),
        truncated:
          opts.storeBody !== false &&
          (masked.length > MAX_RECORDED_BODY || raw.length > MAX_READ_BYTES),
        sizeBytes: raw.length,
        ...(opts.storeBody === false ? { bodyOmitted: true } : {}),
      },
    },
  };
}

/** The request went out but nothing came back; keeps what was sent for the run page. */
export class ApiSendError extends Error {
  constructor(
    message: string,
    readonly partial: { record: ApiRecord['request']; durationMs: number },
  ) {
    super(message);
    this.name = 'ApiSendError';
  }
}

type Token = string | number | typeof WILDCARD;
const WILDCARD = Symbol('wildcard');

function tokenize(path: string): Token[] {
  const p = path.trim();
  const tokens: Token[] = [];
  const re = /\.(\*|[A-Za-z_$][\w$-]*)|\[(\*)\]|\[(\d+)\]|\[(?:'([^']*)'|"([^"]*)")\]/y;
  let i = p.startsWith('$') ? 1 : 0;
  if (i === 0 && !p.startsWith('.')) {
    for (const part of p.split('.')) tokens.push(part === '*' ? WILDCARD : part);
    return tokens;
  }
  while (i < p.length) {
    re.lastIndex = i;
    const m = re.exec(p);
    if (!m)
      throw new Error(
        `"${path}" is not a valid path. Use something like $.data.items[0].id, or $.items[*].id for every item.`,
      );
    if (m[1] !== undefined) tokens.push(m[1] === '*' ? WILDCARD : m[1]);
    else if (m[2] !== undefined) tokens.push(WILDCARD);
    else if (m[3] !== undefined) tokens.push(Number(m[3]));
    else tokens.push(m[4] ?? m[5] ?? '');
    i = re.lastIndex;
  }
  return tokens;
}

/** True when a path has a * in it, so it can match more than one value. */
export const hasWildcard = (path: string): boolean => {
  try {
    return tokenize(path).includes(WILDCARD);
  } catch {
    return false;
  }
};

function step(cur: unknown, t: string | number): { found: boolean; value?: unknown } {
  if (cur === null || typeof cur !== 'object') return { found: false };
  if (typeof t === 'number') {
    if (!Array.isArray(cur) || t >= cur.length) return { found: false };
    return { found: true, value: cur[t] };
  }
  const key = Array.isArray(cur) && /^\d+$/.test(t) ? Number(t) : t;
  if (!Object.prototype.hasOwnProperty.call(cur, key)) return { found: false };
  return { found: true, value: (cur as Record<string | number, unknown>)[key] };
}

/**
 * Reads a value from parsed JSON with paths like $.data.items[0].id or $['a b'].
 * A * matches every item or key ($.items[*].id): the value is then the list of everything found.
 */
export function readJsonPath(data: unknown, path: string): { found: boolean; value?: unknown } {
  const p = path.trim();
  if (p === '' || p === '$') return { found: true, value: data };
  const tokens = tokenize(p);
  if (!tokens.includes(WILDCARD)) {
    let cur: unknown = data;
    for (const t of tokens as (string | number)[]) {
      const r = step(cur, t);
      if (!r.found) return { found: false };
      cur = r.value;
    }
    return { found: true, value: cur };
  }
  let level: unknown[] = [data];
  for (const t of tokens) {
    const next: unknown[] = [];
    for (const cur of level) {
      if (t === WILDCARD) {
        if (Array.isArray(cur)) next.push(...cur);
        else if (cur !== null && typeof cur === 'object') next.push(...Object.values(cur));
      } else {
        const r = step(cur, t);
        if (r.found) next.push(r.value);
      }
    }
    level = next;
  }
  return { found: level.length > 0, value: level };
}

const TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'];
function isOfType(x: unknown, want: string): boolean {
  if (want === 'null') return x === null;
  if (want === 'array') return Array.isArray(x);
  if (want === 'object') return x !== null && typeof x === 'object' && !Array.isArray(x);
  if (want === 'integer') return Number.isInteger(x);
  return typeof x === want;
}
/** "2xx" or "200-299" as a low and a high number, both included. */
function parseRange(text: string): [number, number] | undefined {
  const t = text.trim().toLowerCase();
  const x = /^([1-9])xx$/.exec(t);
  if (x) return [Number(x[1]) * 100, Number(x[1]) * 100 + 99];
  const m = /^(-?\d+(?:\.\d+)?)\s*(?:-|\.\.|to)\s*(-?\d+(?:\.\d+)?)$/.exec(t);
  if (!m) return undefined;
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  return lo <= hi ? [lo, hi] : undefined;
}

const asText = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x));

function parseBody(ex: ApiExchange): unknown {
  try {
    return JSON.parse(ex.bodyText);
  } catch {
    throw new Error(
      'The response is not JSON, so it has no values to read by path. Check the status and the Content-Type header first.',
    );
  }
}

/** Saves values from the response into variables. Throws when a value is missing. */
export function saveFromResponse(
  step: ApiRequestStep,
  ex: ApiExchange,
  vars: Record<string, string>,
): void {
  for (const s of step.save) {
    if (s.from === 'status') vars[s.variable] = String(ex.status);
    else if (s.from === 'header') {
      const val = ex.headers[s.path.toLowerCase()];
      if (val === undefined)
        throw new Error(
          `The response has no "${s.path}" header, so {{${s.variable}}} could not be saved.`,
        );
      vars[s.variable] = val;
    } else {
      const r = readJsonPath(parseBody(ex), s.path);
      if (!r.found || r.value === undefined)
        throw new Error(
          `The response has nothing at ${s.path}, so {{${s.variable}}} could not be saved.`,
        );
      vars[s.variable] = asText(r.value);
    }
  }
}

/** Checks the last response. Throws a plain-language error when the check fails. */
export function assertApi(
  step: ApiAssertStep,
  ex: ApiExchange | undefined,
  vars: Record<string, string>,
): void {
  if (!ex)
    throw new Error(
      'There is no response to check yet. Add a "Send request" step before this one.',
    );
  const expected = fill(step.expected, vars);
  let label: string;
  let found = true;
  let value: unknown;
  switch (step.check) {
    case 'status':
      label = 'The response status';
      value = ex.status;
      break;
    case 'responseTime':
      label = 'The response time';
      value = ex.durationMs;
      break;
    case 'header': {
      label = `The "${step.path}" header`;
      value = ex.headers[fill(step.path, vars).toLowerCase()];
      found = value !== undefined;
      break;
    }
    case 'jsonPath': {
      label = step.path ? `The value at ${step.path}` : 'The response body';
      const r = readJsonPath(parseBody(ex), fill(step.path, vars));
      found = r.found;
      value = r.value;
      break;
    }
  }
  const shown = found ? asText(value) : 'missing';
  const many = step.check === 'jsonPath' && hasWildcard(fill(step.path, vars));
  // A path with * is checked against every value it finds, except for the checks about the list itself.
  const values = many && Array.isArray(value) ? value : [value];
  const forEach = (ok: (x: unknown) => boolean) => found && values.every(ok);
  const scalar = (x: unknown) => asText(x);
  const num = (x: unknown) => (typeof x === 'number' ? x : Number(x));
  switch (step.compare) {
    case 'exists':
      if (!found) throw new Error(`${label} is missing. Check the request, or the path.`);
      return;
    case 'notExists':
      if (found) throw new Error(`${label} is there (${shown}), but it should not be.`);
      return;
    case 'equals':
      if (!forEach((x) => scalar(x) === expected))
        throw new Error(`${label} is ${shown}, but it should be ${expected}.`);
      return;
    case 'notEquals':
      if (found && values.some((x) => scalar(x) === expected))
        throw new Error(`${label} is ${shown}, but it should not be ${expected}.`);
      return;
    case 'contains':
      if (!forEach((x) => scalar(x).includes(expected)))
        throw new Error(`${label} is ${shown}, which does not contain ${expected}.`);
      return;
    case 'lessThan':
      if (!forEach((x) => num(x) < Number(expected)))
        throw new Error(`${label} is ${shown}, but it should be less than ${expected}.`);
      return;
    case 'greaterThan':
      if (!forEach((x) => num(x) > Number(expected)))
        throw new Error(`${label} is ${shown}, but it should be greater than ${expected}.`);
      return;
    case 'matches': {
      let re: RegExp;
      try {
        re = new RegExp(expected);
      } catch {
        throw new Error(`"${expected}" is not a valid pattern. Check the brackets and slashes.`);
      }
      if (!forEach((x) => re.test(scalar(x))))
        throw new Error(`${label} is ${shown}, which does not match the pattern ${expected}.`);
      return;
    }
    case 'lengthEquals':
    case 'lengthAtLeast':
    case 'lengthAtMost': {
      const len = found
        ? Array.isArray(value)
          ? value.length
          : typeof value === 'string'
            ? value.length
            : undefined
        : undefined;
      if (len === undefined)
        throw new Error(`${label} is ${shown}, which is not a list, so it has no length to check.`);
      const n = Number(expected);
      if (step.compare === 'lengthEquals' && len !== n)
        throw new Error(`${label} has ${len} items, but it should have ${expected}.`);
      if (step.compare === 'lengthAtLeast' && len < n)
        throw new Error(`${label} has ${len} items, but it should have at least ${expected}.`);
      if (step.compare === 'lengthAtMost' && len > n)
        throw new Error(`${label} has ${len} items, but it should have at most ${expected}.`);
      return;
    }
    case 'inRange': {
      const range = parseRange(expected);
      if (!range)
        throw new Error(
          `"${expected}" is not a range. Write it like 2xx, or 200-299 (low and high, both included).`,
        );
      if (!forEach((x) => num(x) >= range[0] && num(x) <= range[1]))
        throw new Error(
          `${label} is ${shown}, but it should be between ${range[0]} and ${range[1]}.`,
        );
      return;
    }
    case 'isType': {
      const want = expected.trim().toLowerCase();
      if (!TYPES.includes(want))
        throw new Error(`"${expected}" is not a type. Use one of: ${TYPES.join(', ')}.`);
      if (!found) throw new Error(`${label} is missing, so its type cannot be checked.`);
      if (!values.every((x) => isOfType(x, want)))
        throw new Error(
          `${label} is ${shown}, which is not ${want === 'array' || want === 'object' ? 'an' : 'a'} ${want}.`,
        );
      return;
    }
    case 'everyHas': {
      const field = expected.trim();
      if (!field) throw new Error('Enter the field every item should have, for example id.');
      if (!found || !Array.isArray(value))
        throw new Error(
          `${label} is ${shown}, which is not a list, so its items cannot be checked.`,
        );
      const bad = value.findIndex(
        (item) =>
          item === null ||
          typeof item !== 'object' ||
          !(field in (item as Record<string, unknown>)),
      );
      if (bad >= 0)
        throw new Error(
          `Item ${bad + 1} of ${label} has no "${field}" field, but every item should.`,
        );
      return;
    }
    case 'oneOf': {
      const options = expected.split(',').map((o) => o.trim());
      if (!forEach((x) => options.includes(scalar(x))))
        throw new Error(`${label} is ${shown}, but it should be one of ${options.join(', ')}.`);
      return;
    }
    case 'jsonSchema': {
      if (!found)
        throw new Error(`${label} is missing, so it cannot be checked against the schema.`);
      const errors = validateJsonSchema(expected, value);
      if (errors.length > 0)
        throw new Error(
          `${label} does not fit the JSON Schema: ${errors.slice(0, 3).join('; ')}${errors.length > 3 ? ` (and ${errors.length - 3} more)` : ''}.`,
        );
      return;
    }
  }
}

/** Plain-language problems found when checking a value against a JSON Schema. Empty means it fits. */
function validateJsonSchema(schemaText: string, value: unknown): string[] {
  let schema: object;
  try {
    schema = JSON.parse(schemaText) as object;
  } catch {
    throw new Error('The JSON Schema is not valid JSON. Check the commas and quotes.');
  }
  // Ajv is built once per call: schemas differ per step and calls are rare.
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats.default(ajv);
  let validate;
  try {
    validate = ajv.compile(schema);
  } catch (e) {
    throw new Error(
      `The JSON Schema could not be used: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  if (validate(value)) return [];
  return (validate.errors ?? []).map(
    (e) => `${e.instancePath ? `at ${e.instancePath} ` : ''}${e.message ?? 'is not valid'}`,
  );
}

function reason(e: unknown): string {
  const cause = (e as { cause?: { code?: string; errors?: { code?: string }[]; message?: string } })
    .cause;
  const code = cause?.code ?? cause?.errors?.find((x) => x.code)?.code;
  const text: Record<string, string> = {
    ECONNREFUSED: 'the connection was refused',
    ENOTFOUND: 'the host name was not found',
    ECONNRESET: 'the connection was closed',
  };
  return (
    (code && text[code]) || code || cause?.message || (e instanceof Error ? e.message : String(e))
  );
}

/** One token a run asked for; later steps with the same settings reuse it. */
export type TokenCache = Map<string, string>;

type ApiTokenStep = Extract<Step, { type: 'apiToken' }>;

/**
 * Asks the token address for an access token (OAuth 2 client credentials or password grant) and keeps it in
 * the variable. Returns what to show on the run page; the token itself is never shown.
 */
export async function fetchApiToken(
  step: ApiTokenStep,
  opts: SendOptions & { cache: TokenCache },
): Promise<{ token: string; record: ApiRecord; cached: boolean }> {
  const v = (s: string) => fill(s, opts.variables);
  const form = new URLSearchParams();
  form.set('grant_type', step.grant === 'password' ? 'password' : 'client_credentials');
  if (step.grant === 'password') {
    form.set('username', v(step.username));
    form.set('password', v(step.password));
  }
  if (step.scope.trim()) form.set('scope', v(step.scope).trim());
  const id = v(step.clientId);
  const secret = v(step.clientSecret);
  const key = JSON.stringify([
    v(step.tokenUrl),
    step.grant,
    id,
    secret,
    v(step.username),
    v(step.password),
    v(step.scope),
  ]);
  let url: URL;
  try {
    url = new URL(v(step.tokenUrl), opts.baseUrl);
  } catch {
    throw new Error(
      `"${maskText(v(step.tokenUrl), opts.secrets)}" is not a web address. Use the full address that hands out tokens, such as https://auth.example.com/oauth/token.`,
    );
  }
  const shown: ApiRecord['request'] = {
    method: 'POST',
    url: maskText(url.toString(), opts.secrets),
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: '***' },
    body: `grant_type=${form.get('grant_type') ?? ''}${step.scope.trim() ? `&scope=${encodeURIComponent(v(step.scope).trim())}` : ''}`,
  };
  const hit = opts.cache.get(key);
  if (hit !== undefined)
    return {
      token: hit,
      cached: true,
      record: { request: shown, durationMs: 0, saved: [{ variable: step.name, value: '***' }] },
    };
  // The client sends its id and secret the standard way, in an Authorization: Basic header.
  const asStep: ApiRequestStep = {
    id: step.id,
    type: 'apiRequest',
    method: 'POST',
    url: url.toString(),
    headers: [],
    query: [],
    body: {
      kind: 'form',
      content: [...form.entries()].map(([k, val]) => `${k}=${val}`).join('\n'),
    },
    ...(id ? { auth: { kind: 'basic' as const, username: id, password: secret } } : {}),
    save: [],
    followRedirects: true,
  } as ApiRequestStep;
  const ex = await sendApiRequest(asStep, {
    ...opts,
    secrets: [...opts.secrets, secret].filter(Boolean),
  });
  let token = '';
  try {
    const data = JSON.parse(ex.bodyText) as { access_token?: unknown; error?: unknown };
    if (typeof data.access_token === 'string') token = data.access_token;
  } catch {
    /* handled below */
  }
  if (ex.status >= 400 || !token) {
    ex.record.request = shown;
    throw new ApiSendError(
      ex.status >= 400
        ? `The token address answered ${String(ex.status)}. Check the client id and secret, the grant type and the scope.`
        : 'The token address answered, but its answer has no access_token. Check that this is the token address (not the sign-in page).',
      { record: shown, durationMs: ex.durationMs },
    );
  }
  opts.cache.set(key, token);
  const response = ex.record.response;
  return {
    token,
    cached: false,
    record: {
      request: shown,
      durationMs: ex.durationMs,
      ...(response
        ? {
            response: {
              ...response,
              // The token must never reach the run page.
              body: '',
              bodyOmitted: true,
              truncated: false,
            },
          }
        : {}),
      saved: [{ variable: step.name, value: '***' }],
    },
  };
}
