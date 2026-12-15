import type { Step } from '@flowtest/test-format';
import type { Operation } from './parse.js';

/** The starter test for one operation: send it with example data, check the status and the answer's shape. */
export function stepsFor(op: Operation, ids: () => string): Step[] {
  const steps: Step[] = [
    {
      id: ids(),
      type: 'apiRequest',
      method: op.method as Extract<Step, { type: 'apiRequest' }>['method'],
      url: `{{baseUrl}}${op.examplePath}`,
      headers: [],
      query: op.query,
      ...(op.body !== undefined ? { body: { kind: 'json' as const, content: op.body } } : {}),
      save: [],
    },
    {
      id: ids(),
      type: 'apiAssert',
      check: 'status',
      path: '',
      compare: 'equals',
      expected: String(op.status),
    },
  ];
  for (const field of op.answerFields)
    steps.push({
      id: ids(),
      type: 'apiAssert',
      check: 'jsonPath',
      path: `$.${/^[A-Za-z_$][\w$]*$/.test(field) ? field : `['${field.replace(/'/g, '')}']`}`.replace(
        '$.[',
        '$[',
      ),
      compare: 'exists',
      expected: '',
    });
  return steps;
}
