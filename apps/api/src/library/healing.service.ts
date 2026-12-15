import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { migrateDefinition, describeStep, type Locator, type Step } from '@flowtest/test-format';
import { rankLocators } from '@flowtest/playwright-adapter';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import type { z } from 'zod';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { StepGroupsService } from './step-groups.service.js';
import { TestsService } from './tests.service.js';

const WINDOW_DAYS = 30;
const same = (a: Locator, b: Locator) =>
  a.kind === b.kind && a.value === b.value && (a.name ?? '') === (b.name ?? '');

/** True when the step already tries this locator first, so there is nothing left for a person to do. */
function alreadyFirst(step: Step | undefined, locator: Locator): boolean {
  if (!step || !('target' in step) || !step.target) return true; // step gone: nothing to fix
  return same(rankLocators(step.target)[0]!, locator);
}

/** Moves one locator to the front of a step's target and pins it. Other locators are kept as fallbacks. */
function pinLocator(step: Step, locator: Locator): Step | undefined {
  if (!('target' in step) || !step.target) return undefined;
  const clean = (l: Locator): Locator => ({
    kind: l.kind,
    value: l.value,
    ...(l.name ? { name: l.name } : {}),
  });
  const others = step.target.locators.filter((l) => !same(l, locator)).map(clean);
  return {
    ...step,
    target: { ...step.target, locators: [{ ...clean(locator), pinned: true }, ...others] },
  } as Step;
}

@Injectable()
export class HealingService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(TestsService) private readonly tests: TestsService,
    @Inject(StepGroupsService) private readonly groups: StepGroupsService,
  ) {}

  /** Locators that were replaced in recent runs and are still the first choice of their step. */
  async list(
    userId: string,
    projectId: string,
  ): Promise<z.output<typeof C.HealedLocatorListSchema>> {
    await this.lib.project(userId, projectId, 'content.read');
    const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000);
    const rows = await this.prisma.stepResult.findMany({
      where: {
        healed: true,
        runResult: { run: { projectId, createdAt: { gte: since } } },
      },
      orderBy: { runResult: { run: { createdAt: 'desc' } } },
      take: 1000,
      select: {
        heals: true,
        runResult: { select: { run: { select: { id: true, testCaseId: true, createdAt: true } } } },
      },
    });
    type Entry = z.output<typeof C.HealedLocatorSchema>;
    const found = new Map<string, Entry>();
    for (const r of rows) {
      const run = r.runResult.run;
      for (const h of r.heals as C.Heal[]) {
        const where = h.stepGroupId ? `g:${h.stepGroupId}` : `t:${run.testCaseId}`;
        const key = `${where}:${h.stepId}:${h.from.kind}:${h.from.value}:${h.to.kind}:${h.to.value}`;
        const e = found.get(key);
        if (e) e.count++;
        else
          found.set(key, {
            key,
            testId: h.stepGroupId ? null : run.testCaseId,
            testName: null,
            stepGroupId: h.stepGroupId ?? null,
            stepGroupName: null,
            stepId: h.stepId,
            stepDescription: '',
            from: h.from,
            to: h.to,
            count: 1,
            lastRunId: run.id,
            lastAt: run.createdAt.toISOString(),
          });
      }
    }
    // Drop anything already fixed and fill in names from the current versions.
    const items: Entry[] = [];
    for (const e of found.values()) {
      let steps: Step[] | undefined;
      if (e.testId) {
        const t = await this.prisma.testCase.findUnique({
          where: { id: e.testId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!t || t.archivedAt) continue;
        e.testName = t.name;
        steps = t.versions[0] ? migrateDefinition(t.versions[0].definition).steps : [];
      } else if (e.stepGroupId) {
        const g = await this.prisma.stepGroup.findUnique({
          where: { id: e.stepGroupId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!g || g.archivedAt) continue;
        e.stepGroupName = g.name;
        steps = g.versions[0] ? migrateDefinition(g.versions[0].definition).steps : [];
      }
      const step = steps?.find((s) => s.id === e.stepId);
      if (!step || alreadyFirst(step, e.to)) continue;
      e.stepDescription = describeStep(step, {});
      items.push(e);
    }
    items.sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt));
    return { items };
  }

  /** Makes the healed locator the step's first choice, as a new version of the test or step group. */
  async apply(
    userId: string,
    projectId: string,
    input: z.output<typeof C.ApplyHealedLocatorSchema>,
  ) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    const missing = 'That step was not found. It may have been changed since the run.';
    if (input.testId) {
      const test = await this.prisma.testCase.findFirst({
        where: { id: input.testId, projectId },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
      const current = test?.versions[0];
      if (!test || !current) throw new NotFoundException(missing);
      const def = migrateDefinition(current.definition);
      const pinned = this.rewrite(def.steps, input.stepId, input.locator, missing);
      const res = await this.tests.saveVersion(userId, test.id, {
        definition: { ...def, steps: pinned },
        note: 'Use the locator that self-healing found',
        baseVersion: current.version,
      });
      return { version: res.version.version };
    }
    const group = await this.prisma.stepGroup.findFirst({
      where: { id: input.stepGroupId!, projectId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const current = group?.versions[0];
    if (!group || !current) throw new NotFoundException(missing);
    const def = migrateDefinition(current.definition);
    const pinned = this.rewrite(def.steps, input.stepId, input.locator, missing);
    const res = await this.groups.saveVersion(userId, group.id, {
      definition: { ...def, steps: pinned },
      note: 'Use the locator that self-healing found',
      baseVersion: current.version,
    });
    return { version: res.version.version };
  }

  private rewrite(steps: Step[], stepId: string, locator: Locator, missing: string): Step[] {
    const i = steps.findIndex((s) => s.id === stepId);
    const next = i >= 0 ? pinLocator(steps[i]!, locator) : undefined;
    if (!next) throw new NotFoundException(missing);
    return steps.map((s, k) => (k === i ? next : s));
  }
}
