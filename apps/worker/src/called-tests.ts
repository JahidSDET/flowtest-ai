import type { PrismaClient } from '@flowtest/db';
import type { ExportStepGroup } from '@flowtest/playwright-adapter';
import { environmentLogin, type SecretBox } from '@flowtest/server-kit';
import { migrateDefinition, type Step } from '@flowtest/test-format';

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

const testsCalled = (steps: Step[]) =>
  steps.flatMap((s) => (s.type === 'callApiTest' ? [s.testId] : []));

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

/**
 * An API test belongs to another project, so its {{variables}} are that project's. They are filled
 * in here (values live in the worker only) and paths such as /users start from that project's base URL.
 */
export function bindApiTest(
  steps: Step[],
  values: Record<string, string>,
  baseUrl: string,
): Step[] {
  const fill = (s: string) => s.replace(VAR, (whole, k: string) => values[k] ?? whole);
  const base = baseUrl.replace(/\/$/, '');
  return steps.map((step) => {
    const bound = mapStrings(step, fill) as Step;
    if (
      bound.type === 'apiRequest' &&
      base &&
      !SCHEME.test(bound.url) &&
      !bound.url.startsWith('{{')
    )
      return { ...bound, url: `${base}${bound.url.startsWith('/') ? '' : '/'}${bound.url}` };
    if (
      bound.type === 'apiToken' &&
      base &&
      !SCHEME.test(bound.tokenUrl) &&
      !bound.tokenUrl.startsWith('{{')
    )
      return {
        ...bound,
        tokenUrl: `${base}${bound.tokenUrl.startsWith('/') ? '' : '/'}${bound.tokenUrl}`,
      };
    return bound;
  });
}

/**
 * The API tests that steps call (and the ones those call), ready to run as step groups under the
 * test's id. Also returns their secret values, so they are masked in every message.
 */
export async function loadCalledTests(
  prisma: PrismaClient,
  secrets: SecretBox,
  organizationId: string,
  environmentName: string | null,
  startSteps: Step[][],
): Promise<{ groups: ExportStepGroup[]; secretValues: string[] }> {
  const groups: ExportStepGroup[] = [];
  const secretValues: string[] = [];
  const queue = startSteps.flatMap(testsCalled);
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const test = await prisma.testCase.findFirst({
      where: { id, archivedAt: null, project: { organizationId, kind: 'API', archivedAt: null } },
      include: {
        versions: { where: {}, orderBy: { version: 'desc' }, take: 1 },
        project: { include: { environments: true } },
      },
    });
    const version = test?.versions[0];
    if (!test || !version) continue; // the runner explains it when the step is reached
    const envs = test.project.environments;
    const env =
      envs.find((e) => e.name === environmentName) ?? envs.find((e) => e.isDefault) ?? envs[0];
    const rows = await prisma.variable.findMany({
      where: {
        projectId: test.projectId,
        OR: [{ environmentId: null }, { environmentId: env?.id ?? '-' }],
      },
    });
    const values: Record<string, string> = { baseUrl: env?.baseUrl ?? '' };
    for (const v of rows.sort((a, b) => Number(!!a.environmentId) - Number(!!b.environmentId))) {
      if (v.isSecret) {
        const plain = secrets.decrypt(v.value);
        values[v.key] = plain;
        secretValues.push(plain);
      } else values[v.key] = v.value;
    }
    const login = environmentLogin(env ?? null, secrets);
    Object.assign(values, login.variables);
    secretValues.push(...login.secretValues);
    const steps = migrateDefinition(version.definition).steps;
    groups.push({ id, name: test.name, steps: bindApiTest(steps, values, env?.baseUrl ?? '') });
    queue.push(...testsCalled(steps));
  }
  return { groups, secretValues };
}
