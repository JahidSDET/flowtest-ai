import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head'] as const;

export interface Operation {
  /** "GET /pets/{petId}" */
  key: string;
  method: string;
  path: string;
  summary: string;
  tag: string;
  /** Query parameters worth sending (required ones) with example values. */
  query: { name: string; value: string }[];
  /** The path with its {parameters} replaced by example values. */
  examplePath: string;
  /** JSON example body, when the operation takes one. */
  body?: string;
  /** The first 2xx status the description lists. */
  status: number;
  /** Required top-level properties of a JSON object answer. */
  answerFields: string[];
  /** The 2xx answer's JSON Schema with every $ref filled in, as JSON text. Absent when the description gives none. */
  responseSchema?: string;
  /** The request body's JSON Schema, filled in the same way. */
  bodySchema?: string;
  /** Top-level fields of a JSON object body, for generated negative tests. */
  bodyFields: { name: string; type: string; required: boolean }[];
  /** True when the description says the operation needs sign-in (a security requirement). */
  needsAuth: boolean;
  /** Changes when anything FlowTest uses from this operation changes. */
  hash: string;
}

export interface ApiDescription {
  title: string;
  version: string;
  /** The first server address, when the file names one. */
  serverUrl: string | null;
  /** A path prefix every operation shares (Swagger 2 basePath). */
  basePath: string;
  operations: Operation[];
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

export class OpenApiError extends Error {}

/** Reads JSON or YAML text. */
export function readDocument(text: string): Obj {
  let doc: unknown;
  try {
    doc = text.trimStart().startsWith('{') ? JSON.parse(text) : parseYaml(text);
  } catch {
    throw new OpenApiError(
      'This file is not valid JSON or YAML. Export it again from your API tool, or check for a stray character.',
    );
  }
  if (!isObj(doc))
    throw new OpenApiError(
      'This file is not an OpenAPI or Swagger description. Choose another file.',
    );
  return doc;
}

function resolve(root: Obj, node: unknown, seen: string[] = []): unknown {
  if (!isObj(node) || typeof node.$ref !== 'string') return node;
  const ref = node.$ref;
  if (!ref.startsWith('#/') || seen.includes(ref) || seen.length > 8) return {};
  let cur: unknown = root;
  for (const part of ref.slice(2).split('/'))
    cur = isObj(cur) ? cur[part.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
  return resolve(root, cur, [...seen, ref]);
}

/** A small example value for a schema: its own example, default or first enum value, else a typical one. */
function exampleFor(root: Obj, schema: unknown, depth = 0): unknown {
  const s = resolve(root, schema);
  if (!isObj(s) || depth > 4) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  const all = Array.isArray(s.allOf) ? s.allOf : undefined;
  if (all) {
    const merged: Obj = {};
    for (const part of all) {
      const e = exampleFor(root, part, depth + 1);
      if (isObj(e)) Object.assign(merged, e);
    }
    return merged;
  }
  const pick = (Array.isArray(s.oneOf) ? s.oneOf : Array.isArray(s.anyOf) ? s.anyOf : [])[0];
  if (pick) return exampleFor(root, pick, depth + 1);
  const type = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type;
  switch (type) {
    case 'integer':
      return 1;
    case 'number':
      return 1.5;
    case 'boolean':
      return true;
    case 'array':
      return [exampleFor(root, s.items, depth + 1)];
    case 'string':
      return s.format === 'date-time'
        ? '2024-01-01T00:00:00Z'
        : s.format === 'date'
          ? '2024-01-01'
          : s.format === 'email'
            ? 'user@example.com'
            : s.format === 'uuid'
              ? '00000000-0000-4000-8000-000000000000'
              : 'string';
    default: {
      if (isObj(s.properties)) {
        const out: Obj = {};
        for (const [k, v] of Object.entries(s.properties)) out[k] = exampleFor(root, v, depth + 1);
        return out;
      }
      return null;
    }
  }
}

/** Keys that only describe documentation or OpenAPI details, not what a value must look like. */
const DROP = new Set([
  'discriminator',
  'xml',
  'externalDocs',
  'example',
  'examples',
  'deprecated',
  'x-nullable',
  'nullable',
  '$ref',
]);

/** A standalone JSON Schema: every local $ref filled in, nullable turned into a type list. Cycles become {}. */
function inlineSchema(root: Obj, node: unknown, depth = 0, seen: string[] = []): unknown {
  if (Array.isArray(node)) return node.map((n) => inlineSchema(root, n, depth, seen));
  if (!isObj(node)) return node;
  if (typeof node.$ref === 'string') {
    const ref = node.$ref;
    if (!ref.startsWith('#/') || seen.includes(ref) || depth > 8) return {};
    let cur: unknown = root;
    for (const part of ref.slice(2).split('/'))
      cur = isObj(cur) ? cur[part.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
    return inlineSchema(root, cur, depth + 1, [...seen, ref]);
  }
  const out: Obj = {};
  for (const [k, v] of Object.entries(node)) {
    if (DROP.has(k)) continue;
    // Property names are data, not keywords: keep them even when they look like one.
    if (k === 'properties' && isObj(v))
      out[k] = Object.fromEntries(
        Object.entries(v).map(([name, sub]) => [name, inlineSchema(root, sub, depth + 1, seen)]),
      );
    else out[k] = inlineSchema(root, v, depth + 1, seen);
  }
  if ((node.nullable === true || node['x-nullable'] === true) && typeof out.type === 'string')
    out.type = [out.type, 'null'];
  return out;
}

function schemaText(root: Obj, schema: unknown): string | undefined {
  if (!isObj(schema) || Object.keys(schema).length === 0) return undefined;
  const text = JSON.stringify(inlineSchema(root, schema), null, 2);
  return text.length <= 18_000 && text !== '{}' ? text : undefined;
}

function bodyFieldsOf(root: Obj, schema: unknown) {
  const inlined = inlineSchema(root, schema);
  if (!isObj(inlined)) return [];
  const parts = Array.isArray(inlined.allOf) ? inlined.allOf.filter(isObj) : [inlined];
  const props: Record<string, unknown> = Object.assign(
    {},
    ...parts.map((p) => (isObj(p.properties) ? p.properties : {})),
  );
  const required = new Set(
    parts.flatMap((p) => (Array.isArray(p.required) ? (p.required as unknown[]) : [])),
  );
  return Object.entries(props)
    .slice(0, 12)
    .map(([name, sub]) => {
      const t = isObj(sub) ? sub.type : undefined;
      const type = Array.isArray(t)
        ? String(t.find((x) => x !== 'null') ?? 'string')
        : String(t ?? 'string');
      return { name, type, required: required.has(name) };
    });
}

function requiredFields(root: Obj, schema: unknown): string[] {
  const s = resolve(root, schema);
  if (!isObj(s)) return [];
  if (Array.isArray(s.allOf)) return [...new Set(s.allOf.flatMap((p) => requiredFields(root, p)))];
  if (s.type === 'array') return [];
  return Array.isArray(s.required)
    ? s.required.filter((x): x is string => typeof x === 'string')
    : [];
}

/** Turns an OpenAPI 3.x or Swagger 2 document into the list of operations FlowTest can test. */
export function describeApi(doc: Obj): ApiDescription {
  const swagger2 = typeof doc.swagger === 'string' && doc.swagger.startsWith('2');
  const v3 = typeof doc.openapi === 'string' && doc.openapi.startsWith('3');
  if (!swagger2 && !v3)
    throw new OpenApiError(
      'This is not an OpenAPI 3 or Swagger 2 description (it has no "openapi" or "swagger" version). Choose another file.',
    );
  if (!isObj(doc.paths))
    throw new OpenApiError('This description lists no paths, so there is nothing to import.');
  const info = isObj(doc.info) ? doc.info : {};
  let serverUrl: string | null = null;
  let basePath = '';
  if (swagger2) {
    basePath =
      typeof doc.basePath === 'string' && doc.basePath !== '/'
        ? doc.basePath.replace(/\/$/, '')
        : '';
    if (typeof doc.host === 'string') {
      const scheme =
        Array.isArray(doc.schemes) && typeof doc.schemes[0] === 'string' ? doc.schemes[0] : 'https';
      serverUrl = `${scheme}://${doc.host}${basePath}`;
    }
  } else if (
    Array.isArray(doc.servers) &&
    isObj(doc.servers[0]) &&
    typeof doc.servers[0].url === 'string'
  ) {
    serverUrl = doc.servers[0].url;
    try {
      const u = new URL(serverUrl);
      basePath = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    } catch {
      basePath = serverUrl.startsWith('/') && serverUrl !== '/' ? serverUrl.replace(/\/$/, '') : '';
    }
  }
  const operations: Operation[] = [];
  for (const [path, rawItem] of Object.entries(doc.paths)) {
    const item = resolve(doc, rawItem);
    if (!isObj(item)) continue;
    for (const m of METHODS) {
      const op = resolve(doc, item[m]);
      if (!isObj(op)) continue;
      const params = [
        ...(Array.isArray(item.parameters) ? item.parameters : []),
        ...(Array.isArray(op.parameters) ? op.parameters : []),
      ]
        .map((p) => resolve(doc, p))
        .filter(isObj);
      const exampleOf = (p: Obj) =>
        String(
          p.example ??
            exampleFor(doc, p.schema ?? { type: p.type, enum: p.enum, default: p.default }),
        );
      let examplePath = path;
      for (const p of params.filter((x) => x.in === 'path' && typeof x.name === 'string'))
        examplePath = examplePath.replace(
          `{${p.name as string}}`,
          encodeURIComponent(exampleOf(p)),
        );
      const query = params
        .filter((p) => p.in === 'query' && p.required === true && typeof p.name === 'string')
        .map((p) => ({ name: p.name as string, value: exampleOf(p) }));
      let body: string | undefined;
      let bodySchemaNode: unknown;
      if (v3 && isObj(op.requestBody)) {
        const rb = resolve(doc, op.requestBody) as Obj;
        const json = isObj(rb.content) ? rb.content['application/json'] : undefined;
        if (isObj(json)) {
          body = JSON.stringify(json.example ?? exampleFor(doc, json.schema), null, 2);
          bodySchemaNode = json.schema;
        }
      } else if (swagger2) {
        const b = params.find((p) => p.in === 'body');
        if (b) {
          body = JSON.stringify(exampleFor(doc, b.schema), null, 2);
          bodySchemaNode = b.schema;
        }
      }
      const responses = isObj(op.responses) ? op.responses : {};
      const ok = Object.keys(responses)
        .filter((c) => /^2\d\d$/.test(c))
        .sort()[0];
      let answerFields: string[] = [];
      let responseSchema: string | undefined;
      if (ok) {
        const r = resolve(doc, responses[ok]);
        if (isObj(r)) {
          const json = isObj(r.content) ? r.content['application/json'] : undefined;
          const schema = swagger2 ? r.schema : isObj(json) ? json.schema : undefined;
          answerFields = requiredFields(doc, schema).slice(0, 5);
          responseSchema = schemaText(doc, schema);
        }
      }
      const tag = Array.isArray(op.tags) && typeof op.tags[0] === 'string' ? op.tags[0] : '';
      const summary =
        typeof op.summary === 'string'
          ? op.summary
          : typeof op.operationId === 'string'
            ? op.operationId
            : '';
      const base: Omit<Operation, 'hash'> = {
        key: `${m.toUpperCase()} ${path}`,
        method: m.toUpperCase(),
        path,
        summary: summary.slice(0, 200),
        tag,
        query,
        examplePath: basePath + examplePath,
        ...(body !== undefined ? { body } : {}),
        status: ok ? Number(ok) : 200,
        answerFields,
        ...(responseSchema ? { responseSchema } : {}),
        ...(bodySchemaNode && schemaText(doc, bodySchemaNode)
          ? { bodySchema: schemaText(doc, bodySchemaNode) as string }
          : {}),
        bodyFields: bodySchemaNode ? bodyFieldsOf(doc, bodySchemaNode) : [],
        needsAuth: Array.isArray(op.security)
          ? op.security.some((r) => isObj(r) && Object.keys(r).length > 0)
          : Array.isArray(doc.security) &&
            doc.security.some((r) => isObj(r) && Object.keys(r).length > 0),
      };
      operations.push({
        ...base,
        hash: createHash('sha256')
          .update(JSON.stringify({ ...base, summary: '' }))
          .digest('hex')
          .slice(0, 16),
      });
    }
  }
  if (operations.length === 0)
    throw new OpenApiError(
      'This description has paths but no operations FlowTest Genius can test (GET, POST, PUT, PATCH, DELETE or HEAD).',
    );
  return {
    title: typeof info.title === 'string' ? info.title : 'API',
    version: typeof info.version === 'string' ? info.version : '',
    serverUrl,
    basePath,
    operations,
  };
}
