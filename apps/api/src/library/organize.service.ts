import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { Prisma, PrismaClient } from '@flowtest/db';
import {
  CURRENT_SCHEMA_VERSION,
  describeTarget,
  elementsUsed,
  linkSteps,
  mergeSteps,
  migrateDefinition,
  planOrganize,
  type Locator,
  type OrganizePlan,
  type OrganizeTest,
  type Target,
  type TestDefinition,
} from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { TestsService } from './tests.service.js';

type RunItem = { testId: string; fromVersion: number; toVersion: number };
type Result = z.output<typeof C.OrganizeResultSchema>;
const NOTE = 'Organized into pages';
const UNDO_NOTE = 'Undo organize';

const locKey = (l: Locator) => JSON.stringify([l.kind, l.value, l.name ?? null, l.exact ?? false]);

/**
 * "Organize my tests": dry run, apply and undo. Never changes a test without an explicit confirmation, never edits a
 * stored version (apply and undo add new versions), and merges by step so edits made in between are kept.
 */
@Injectable()
export class OrganizeService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(TestsService) private readonly tests: TestsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private read(json: unknown): TestDefinition {
    return migrateDefinition(json);
  }

  /** Pages and elements in use (not archived), with each element's current locators. */
  private async library(projectId: string) {
    const pages = await this.prisma.page.findMany({
      where: { projectId, archivedAt: null },
      include: { elements: { where: { archivedAt: null } } },
      orderBy: { createdAt: 'asc' },
    });
    const els = pages.flatMap((p) => p.elements);
    const versions = await this.prisma.elementVersion.findMany({
      where: { OR: els.map((e) => ({ elementId: e.id, version: e.currentVersion })) },
    });
    const targetOf = new Map(versions.map((v) => [v.elementId, v.target as unknown as Target]));
    return {
      pages: pages.map((p) => ({
        id: p.id,
        name: p.name,
        urlPatterns: Array.isArray(p.urlPatterns) ? (p.urlPatterns as string[]) : [],
      })),
      elements: els
        .filter((e) => targetOf.has(e.id))
        .map((e) => ({
          id: e.id,
          pageId: e.pageId,
          name: e.name,
          locators: targetOf.get(e.id)!.locators,
        })),
    };
  }

  private async currentTests(projectId: string): Promise<OrganizeTest[]> {
    const rows = await this.prisma.testCase.findMany({
      where: { projectId, archivedAt: null },
      select: { id: true, name: true, currentVersion: true },
    });
    const versions = await this.prisma.testVersion.findMany({
      where: { OR: rows.map((r) => ({ testCaseId: r.id, version: r.currentVersion })) },
    });
    const byId = new Map(versions.map((v) => [v.testCaseId, v]));
    const out: OrganizeTest[] = [];
    for (const r of rows) {
      const v = byId.get(r.id);
      if (!v) continue;
      try {
        out.push({
          testId: r.id,
          name: r.name,
          version: v.version,
          steps: this.read(v.definition).steps,
        });
      } catch {
        /* an unreadable test is left alone */
      }
    }
    return out;
  }

  private view(plan: OrganizePlan): z.output<typeof C.OrganizePlanSchema> {
    return {
      pages: plan.pages,
      elements: plan.elements.map((e) => ({
        key: e.key,
        pageKey: e.pageKey,
        existingId: e.existingId,
        name: e.name,
        found: describeTarget({ locators: e.locators }),
        locatorCount: e.locators.length,
        uses: e.uses,
        tests: e.tests,
      })),
      nearDuplicates: plan.nearDuplicates,
      tests: plan.tests,
      summary: plan.summary,
    };
  }

  /** Dry run: nothing is written. */
  async preview(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    const lib = await this.library(projectId);
    return this.view(planOrganize(await this.currentTests(projectId), lib.pages, lib.elements));
  }

  async apply(
    userId: string,
    projectId: string,
    input: z.output<typeof C.OrganizeApplySchema>,
  ): Promise<Result> {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    const skipped: Result['skipped'] = [];
    const keptEdits: Result['keptEdits'] = [];

    // Re-plan from exactly the versions the person reviewed, so the keys and names match what they saw.
    const testRows = await this.prisma.testCase.findMany({
      where: { id: { in: input.basis.map((b) => b.testId) }, projectId },
      select: { id: true, name: true, archivedAt: true, currentVersion: true },
    });
    const rowById = new Map(testRows.map((r) => [r.id, r]));
    const basisRows = await this.prisma.testVersion.findMany({
      where: { OR: input.basis.map((b) => ({ testCaseId: b.testId, version: b.version })) },
    });
    const basisById = new Map(basisRows.map((v) => [v.testCaseId, v]));
    const basis: OrganizeTest[] = [];
    for (const b of input.basis) {
      const row = rowById.get(b.testId);
      const v = basisById.get(b.testId);
      if (!row || !v) {
        skipped.push({ testId: b.testId, name: row?.name ?? '', reason: 'The test was deleted.' });
        continue;
      }
      if (row.archivedAt) {
        skipped.push({ testId: row.id, name: row.name, reason: 'The test was archived.' });
        continue;
      }
      basis.push({
        testId: row.id,
        name: row.name,
        version: v.version,
        steps: this.read(v.definition).steps,
      });
    }
    const lib = await this.library(projectId);
    const plan = planOrganize(basis, lib.pages, lib.elements);

    // Merges: every key in a group points at one survivor (an existing element if the group has one).
    const alias = new Map<string, string>();
    const plannedByKey = new Map(plan.elements.map((e) => [e.key, e]));
    for (const group of input.merges) {
      const known = group.filter((k) => plannedByKey.has(k));
      if (known.length < 2) continue;
      const pages = new Set(known.map((k) => plannedByKey.get(k)!.pageKey));
      if (pages.size > 1)
        throw new UnprocessableEntityException('Only elements on the same page can be merged.');
      const survivor = known.find((k) => plannedByKey.get(k)!.existingId) ?? known[0]!;
      for (const k of known) if (k !== survivor) alias.set(k, survivor);
    }
    const resolve = (k: string) => alias.get(k) ?? k;

    // Which new pages and elements are really needed after merges.
    const neededKeys = new Set(
      Object.values(plan.assignments).flatMap((a) => Object.values(a).map(resolve)),
    );
    const pageByKey = new Map(plan.pages.map((p) => [p.key, p]));
    const elementId = new Map<string, string>();
    const pageId = new Map<string, string>();
    for (const e of plan.elements) if (e.existingId) elementId.set(e.key, e.existingId);
    for (const p of plan.pages) if (p.existingId) pageId.set(p.key, p.existingId);
    const createdPageIds: string[] = [];
    const createdElementIds: string[] = [];

    if (plan.tests.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        const takenPages = new Set(
          (await tx.page.findMany({ where: { projectId }, select: { name: true } })).map((p) =>
            p.name.toLowerCase(),
          ),
        );
        const unique = (wanted: string, taken: Set<string>) => {
          let name = wanted.slice(0, 120);
          for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted.slice(0, 110)} ${n}`;
          taken.add(name.toLowerCase());
          return name;
        };
        const namesOnPage = new Map<string, Set<string>>();
        for (const key of [...neededKeys].sort()) {
          const el = plannedByKey.get(key)!;
          if (el.existingId) continue;
          let pid = pageId.get(el.pageKey);
          if (!pid) {
            const p = pageByKey.get(el.pageKey)!;
            const created = await tx.page.create({
              data: {
                projectId,
                name: unique(input.pageNames[p.key] ?? p.name, takenPages),
                urlPatterns: p.urlPattern ? [p.urlPattern] : [],
                createdById: userId,
              },
            });
            pid = created.id;
            pageId.set(el.pageKey, pid);
            createdPageIds.push(pid);
          }
          if (!namesOnPage.has(pid))
            namesOnPage.set(
              pid,
              new Set(
                (
                  await tx.pageElement.findMany({ where: { pageId: pid }, select: { name: true } })
                ).map((e) => e.name.toLowerCase()),
              ),
            );
          // Merged elements keep every way of finding them: the others' locators become fallbacks.
          const locators = [...el.locators];
          const seen = new Set(locators.map(locKey));
          for (const [from, to] of alias)
            if (to === key)
              for (const l of plannedByKey.get(from)!.locators)
                if (!seen.has(locKey(l)) && locators.length < 10) {
                  locators.push(l);
                  seen.add(locKey(l));
                }
          const created = await tx.pageElement.create({
            data: {
              pageId: pid,
              name: unique(input.elementNames[key] ?? el.name, namesOnPage.get(pid)!),
              currentVersion: 1,
              createdById: userId,
            },
          });
          await tx.elementVersion.create({
            data: {
              elementId: created.id,
              version: 1,
              schemaVersion: CURRENT_SCHEMA_VERSION,
              target: { locators } as unknown as Prisma.InputJsonValue,
              note: NOTE,
              createdById: userId,
            },
          });
          elementId.set(key, created.id);
          createdElementIds.push(created.id);
        }
      });
    }

    // One new version per test, merged against whatever the test looks like now.
    const items: RunItem[] = [];
    const basisByTest = new Map(basis.map((b) => [b.testId, b]));
    for (const t of plan.tests) {
      const b = basisByTest.get(t.testId)!;
      const ours = linkSteps(b.steps, plan.assignments[t.testId]!, (k) =>
        elementId.get(resolve(k)),
      );
      const outcome = await this.writeMerged(userId, t.testId, t.name, b.steps, ours, NOTE);
      if ('skip' in outcome) skipped.push({ testId: t.testId, name: t.name, reason: outcome.skip });
      else {
        items.push({ testId: t.testId, fromVersion: outcome.from, toVersion: outcome.to });
        if (outcome.kept) keptEdits.push({ testId: t.testId, name: t.name, steps: outcome.kept });
      }
    }

    let runId: string | null = null;
    if (items.length > 0 || createdElementIds.length > 0) {
      const run = await this.prisma.organizeRun.create({
        data: {
          projectId,
          createdById: userId,
          items: items as unknown as Prisma.InputJsonValue,
          createdPageIds,
          createdElementIds,
        },
      });
      runId = run.id;
      await this.audit.record({
        action: 'tests.organized',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'organize_run',
        resourceId: run.id,
        metadata: {
          projectId,
          tests: items.length,
          pages: createdPageIds.length,
          elements: createdElementIds.length,
          keptEdits: keptEdits.length,
          skipped: skipped.length,
        },
      });
    }
    return {
      runId,
      changedTests: items.length,
      createdPages: createdPageIds.length,
      createdElements: createdElementIds.length,
      keptEdits,
      skipped,
    };
  }

  /**
   * Writes `ours` onto the test's current version with a three-way merge against `base`, as a new version.
   * A test still at the base version simply gets `ours`.
   */
  private async writeMerged(
    userId: string,
    testId: string,
    name: string,
    base: TestDefinition['steps'],
    ours: TestDefinition['steps'],
    note: string,
  ): Promise<{ from: number; to: number; kept: number } | { skip: string }> {
    const test = await this.prisma.testCase.findUnique({ where: { id: testId } });
    if (!test || test.archivedAt) return { skip: 'The test was deleted or archived.' };
    const current = await this.prisma.testVersion.findUnique({
      where: { testCaseId_version: { testCaseId: testId, version: test.currentVersion } },
    });
    if (!current) return { skip: 'The test could not be read.' };
    let def: TestDefinition;
    try {
      def = this.read(current.definition);
    } catch {
      return { skip: 'The test could not be read.' };
    }
    const merged = mergeSteps(base, ours, def.steps);
    if (merged.changed === 0)
      return {
        skip: merged.kept.length
          ? 'Every step to change was edited since, so the newer edits were kept and nothing changed.'
          : 'Nothing to change.',
      };
    try {
      const r = await this.tests.addVersion(
        userId,
        testId,
        { ...def, steps: merged.steps },
        note,
        current.version,
      );
      if (!r.changed) return { skip: 'Nothing to change.' };
      return { from: current.version, to: r.version.version, kept: merged.kept.length };
    } catch (e) {
      if (e instanceof ConflictException)
        return {
          skip: `${name} was saved by someone at the same moment. Run organize again for it.`,
        };
      throw e;
    }
  }

  async listRuns(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const runs = await this.prisma.organizeRun.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: runs.map((r) => r.createdById).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      items: runs.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        byName: r.createdById ? (names.get(r.createdById) ?? null) : null,
        tests: (r.items as unknown as RunItem[]).length,
        createdPages: r.createdPageIds.length,
        createdElements: r.createdElementIds.length,
        undoneAt: r.undoneAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * Puts every test the run touched back as it was before (as a new version), keeping any edit made since, then
   * archives the elements and pages the run created that nothing uses any more. Archived, not deleted: they can be
   * restored from the Pages screen.
   */
  async undo(userId: string, runId: string): Promise<Result> {
    const run = await this.prisma.organizeRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('That organize run was not found.');
    const { project } = await this.lib.project(userId, run.projectId, 'tests.write', true);
    const claimed = await this.prisma.organizeRun.updateMany({
      where: { id: runId, undoneAt: null },
      data: { undoneAt: new Date(), undoneById: userId },
    });
    if (claimed.count !== 1)
      throw new UnprocessableEntityException('This organize run was already undone.');

    const skipped: Result['skipped'] = [];
    const keptEdits: Result['keptEdits'] = [];
    let changed = 0;
    for (const item of run.items as unknown as RunItem[]) {
      const [from, to, test] = await Promise.all([
        this.prisma.testVersion.findUnique({
          where: { testCaseId_version: { testCaseId: item.testId, version: item.fromVersion } },
        }),
        this.prisma.testVersion.findUnique({
          where: { testCaseId_version: { testCaseId: item.testId, version: item.toVersion } },
        }),
        this.prisma.testCase.findUnique({ where: { id: item.testId }, select: { name: true } }),
      ]);
      const name = test?.name ?? '';
      if (!from || !to) {
        skipped.push({ testId: item.testId, name, reason: 'The test was deleted.' });
        continue;
      }
      const outcome = await this.writeMerged(
        userId,
        item.testId,
        name,
        this.read(to.definition).steps,
        this.read(from.definition).steps,
        UNDO_NOTE,
      );
      if ('skip' in outcome) skipped.push({ testId: item.testId, name, reason: outcome.skip });
      else {
        changed++;
        if (outcome.kept) keptEdits.push({ testId: item.testId, name, steps: outcome.kept });
      }
    }

    // Archive what the run created and nothing uses now (tests and step groups, current versions).
    const used = new Set<string>();
    for (const t of await this.currentTests(run.projectId))
      for (const id of elementsUsed(t.steps)) used.add(id);
    const groups = await this.prisma.stepGroup.findMany({
      where: { projectId: run.projectId },
      select: { id: true, currentVersion: true },
    });
    if (groups.length) {
      const gv = await this.prisma.stepGroupVersion.findMany({
        where: { OR: groups.map((g) => ({ stepGroupId: g.id, version: g.currentVersion })) },
      });
      for (const v of gv) {
        try {
          for (const id of elementsUsed(migrateDefinition(v.definition).steps)) used.add(id);
        } catch {
          /* unreadable group: ignore */
        }
      }
    }
    const unused = run.createdElementIds.filter((id) => !used.has(id));
    const now = new Date();
    if (unused.length)
      await this.prisma.pageElement.updateMany({
        where: { id: { in: unused }, archivedAt: null },
        data: { archivedAt: now },
      });
    let archivedPages = 0;
    for (const pid of run.createdPageIds) {
      const live = await this.prisma.pageElement.count({
        where: { pageId: pid, archivedAt: null },
      });
      if (live === 0) {
        await this.prisma.page.updateMany({
          where: { id: pid, archivedAt: null },
          data: { archivedAt: now },
        });
        archivedPages++;
      }
    }
    await this.audit.record({
      action: 'tests.organize_undone',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'organize_run',
      resourceId: runId,
      metadata: {
        projectId: run.projectId,
        tests: changed,
        keptEdits: keptEdits.length,
        archivedElements: unused.length,
        archivedPages,
      },
    });
    return {
      runId,
      changedTests: changed,
      createdPages: 0,
      createdElements: 0,
      keptEdits,
      skipped,
    };
  }
}
