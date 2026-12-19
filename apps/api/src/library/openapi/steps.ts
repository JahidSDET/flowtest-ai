import type { Step } from '@flowtest/test-format';
import type { Operation } from './parse.js';

type Request = Extract<Step, { type: 'apiRequest' }>;
type Check = Extract<Step, { type: 'apiAssert' }>;

const check = (ids: () => string, c: Omit<Check, 'id' | 'type'>): Step => ({
  id: ids(),
  type: 'apiAssert',
  ...c,
});

const request = (
  op: Operation,
  ids: () => string,
  over: Partial<Request> = {},
  noAuth = false,
): Step => ({
  id: ids(),
  type: 'apiRequest',
  method: op.method as Request['method'],
  url: `{{baseUrl}}${op.examplePath}`,
  headers: [],
  query: op.query,
  ...(op.body !== undefined ? { body: { kind: 'json' as const, content: op.body } } : {}),
  // Operations that need sign-in send {{token}}; set it as a variable of the environment.
  ...(op.needsAuth && !noAuth ? { auth: { kind: 'bearer' as const, token: '{{token}}' } } : {}),
  save: [],
  ...over,
});

/** The starter test for one operation: send it with example data, check the status and the answer's shape. */
export function stepsFor(op: Operation, ids: () => string): Step[] {
  const steps: Step[] = [
    request(op, ids),
    check(ids, { check: 'status', path: '', compare: 'equals', expected: String(op.status) }),
  ];
  // The description documents a JSON answer, so the content type should say so too.
  if (op.responseSchema || op.answerFields.length > 0)
    steps.push(
      check(ids, {
        check: 'header',
        path: 'content-type',
        compare: 'contains',
        expected: 'json',
      }),
    );
  for (const field of op.answerFields)
    steps.push(
      check(ids, {
        check: 'jsonPath',
        path: `$.${/^[A-Za-z_$][\w$]*$/.test(field) ? field : `['${field.replace(/'/g, '')}']`}`.replace(
          '$.[',
          '$[',
        ),
        compare: 'exists',
        expected: '',
      }),
    );
  // The contract: the whole answer must fit the description. A drifted API fails here with the field named.
  if (op.responseSchema)
    steps.push(
      check(ids, {
        check: 'jsonPath',
        path: '',
        compare: 'jsonSchema',
        expected: op.responseSchema,
      }),
    );
  return steps;
}

export interface NegativeCase {
  /** Short, stable name for the case ("no-auth", "missing-name"). */
  id: string;
  title: string;
  steps: Step[];
}

const BAD_REQUEST = '400, 422';

function wrongValue(type: string): unknown {
  if (type === 'integer' || type === 'number') return 'not a number';
  if (type === 'boolean') return 'maybe';
  if (type === 'array' || type === 'object') return 'text';
  return 12345;
}

/**
 * Tests that send something wrong and expect the API to refuse it: no sign-in, missing fields,
 * wrong types and a broken body. A refusal is any 4xx the API should use; a 2xx or 5xx fails.
 */
export function negativeCases(op: Operation, ids: () => string): NegativeCase[] {
  const out: NegativeCase[] = [];
  const refused = (expected: string): Step =>
    check(ids, { check: 'status', path: '', compare: 'oneOf', expected });
  if (op.needsAuth) {
    out.push({
      id: 'no-auth',
      title: 'is refused without sign-in',
      steps: [request(op, ids, {}, true), refused('401, 403')],
    });
    out.push({
      id: 'bad-token',
      title: 'is refused with a wrong token',
      steps: [
        request(op, ids, { auth: { kind: 'bearer', token: 'not-a-real-token' } }),
        refused('401, 403'),
      ],
    });
  }
  let example: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = op.body ? JSON.parse(op.body) : undefined;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      example = parsed as Record<string, unknown>;
  } catch {
    example = undefined;
  }
  if (example && op.method !== 'GET' && op.method !== 'HEAD') {
    const withBody = (body: Record<string, unknown>) =>
      request(op, ids, { body: { kind: 'json', content: JSON.stringify(body, null, 2) } });
    for (const f of op.bodyFields.filter((x) => x.required && x.name in example).slice(0, 3)) {
      const { [f.name]: _dropped, ...rest } = example;
      void _dropped;
      out.push({
        id: `missing-${f.name}`,
        title: `is refused without "${f.name}"`,
        steps: [withBody(rest), refused(BAD_REQUEST)],
      });
    }
    for (const f of op.bodyFields.filter((x) => x.name in example).slice(0, 2)) {
      out.push({
        id: `wrong-type-${f.name}`,
        title: `is refused when "${f.name}" has the wrong type`,
        steps: [withBody({ ...example, [f.name]: wrongValue(f.type) }), refused(BAD_REQUEST)],
      });
    }
    out.push({
      id: 'broken-json',
      title: 'is refused when the body is not valid JSON',
      steps: [
        request(op, ids, {
          headers: [{ name: 'content-type', value: 'application/json' }],
          body: { kind: 'text', content: '{"broken":' },
        }),
        refused(BAD_REQUEST),
      ],
    });
  }
  return out;
}
