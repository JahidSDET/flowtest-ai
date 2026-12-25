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
import type { StorageDriver } from '@flowtest/server-kit';
import {
  CURRENT_SCHEMA_VERSION,
  canonicalJson,
  emptyDefinition,
  migrateDefinition,
  type TestDefinition,
} from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import { isRecordNotFound, isUniqueViolation } from '../common/db-errors.js';
import { PRISMA, STORAGE } from '../common/tokens.js';
import { assertNameFree } from '../common/unique-name.js';
import { LibraryAccess } from './library-access.service.js';
import { StepGroupsService } from './step-groups.service.js';

type TestRow = {
  id: string;
  projectId: string;
  suiteId: string | null;
  name: string;
  description: string | null;
  status: 'DRAFT' | 'READY' | 'DEPRECATED';
  archivedAt: Date | null;
  position: number;
  currentVersion: number;
  updatedAt: Date;
  createdVia: string | null;
  reviewedAt: Date | null;
  startSignedIn: boolean;
  tags: { tag: { id: string; name: string; color: string } }[];
};
type VersionRow = {
  version: number;
  schemaVersion: number;
  note: string | null;
  createdById: string | null;
  createdAt: Date;
};

const withTags = { tags: { include: { tag: true }, orderBy: { tag: { name: 'asc' as const } } } };

const API_PROJECT_STEPS: string[] = [
  'apiToken',
  'apiRequest',
  'apiAssert',
  'setVariable',
  'generateValue',
  'callApiTest',
];

@Injectable()
export class TestsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(StepGroupsService) private readonly groups: StepGroupsService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  private summary(t: TestRow) {
    return {
      id: t.id,
      projectId: t.projectId,
      suiteId: t.suiteId,
      name: t.name,
      description: t.description,
      status: t.status,
      archived: t.archivedAt !== null,
      position: t.position,
      currentVersion: t.currentVersion,
      tags: t.tags.map((x) => ({ id: x.tag.id, name: x.tag.name, color: x.tag.color })),
      createdByClaude: t.createdVia === 'CLAUDE',
      reviewNeeded: t.createdVia === 'CLAUDE' && t.reviewedAt === null,
      startSignedIn: t.startSignedIn,
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  private async versionShape(v: VersionRow) {
    const names = await this.userNames(v.createdById ? [v.createdById] : []);
    return this.versionWith(v, names);
  }
  private versionWith(v: VersionRow, names: Map<string, string>) {
    return {
      version: v.version,
      schemaVersion: v.schemaVersion,
      note: v.note,
      createdById: v.createdById,
      createdByName: v.createdById ? (names.get(v.createdById) ?? null) : null,
      createdAt: v.createdAt.toISOString(),
    };
  }
  private async userNames(ids: string[]) {
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /** Stored definitions are upgraded to the current format whenever they are read. */
  private read(definition: unknown): TestDefinition {
    try {
      return migrateDefinition(definition);
    } catch (e) {
      throw new UnprocessableEntityException(
        e instanceof Error ? e.message : 'This test cannot be read.',
      );
    }
  }

  /** The step groups and data table a definition points at must exist in the same project. */
  private async assertReferences(projectId: string, definition: TestDefinition) {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { kind: true, organizationId: true },
    });
    if (project.kind === 'API') {
      // API projects hold request tests only: no browser steps and no browser step groups.
      const bad = definition.steps.find((x) => !API_PROJECT_STEPS.includes(x.type));
      if (bad)
        throw new UnprocessableEntityException(
          'This is an API project, so tests can only have request, check, variable and "run API test" steps. Move browser steps to a UI project.',
        );
    }
    const called = [
      ...new Set(definition.steps.flatMap((x) => (x.type === 'callApiTest' ? [x.testId] : []))),
    ];
    if (called.length) {
      const found = await this.prisma.testCase.findMany({
        where: {
          id: { in: called },
          archivedAt: null,
          project: { organizationId: project.organizationId, kind: 'API', archivedAt: null },
        },
        select: { id: true },
      });
      if (found.length !== called.length)
        throw new UnprocessableEntityException(
          'A step runs an API test that was not found. Pick an active test from an API project in this workspace.',
        );
    }
    await this.groups.assertUsable(projectId, definition.steps);
    if (definition.dataTableId) {
      const t = await this.prisma.dataTable.findFirst({
        where: { id: definition.dataTableId, projectId },
        select: { name: true, columns: true },
      });
      if (!t)
        throw new NotFoundException(
          'The data table this test uses was not found in this project. Choose another table, or none, and save again.',
        );
      const rows = definition.dataRows;
      if (rows?.kind === 'match' && !(t.columns as string[]).includes(rows.column))
        throw new UnprocessableEntityException(
          `The data table "${t.name}" has no column "${rows.column}". Choose one of its columns for the rows to use.`,
        );
    }
  }

  private async assertSuite(projectId: string, suiteId: string | null | undefined) {
    if (!suiteId) return;
    const s = await this.prisma.testSuite.findFirst({ where: { id: suiteId, projectId } });
    if (!s) throw new NotFoundException('That suite was not found in this project.');
  }
  private async assertTags(projectId: string, tagIds: string[]) {
    if (!tagIds.length) return;
    const n = await this.prisma.tag.count({ where: { projectId, id: { in: tagIds } } });
    if (n !== new Set(tagIds).size)
      throw new NotFoundException('One of the tags was not found in this project.');
  }
  private async nextPosition(projectId: string, suiteId: string | null) {
    const agg = await this.prisma.testCase.aggregate({
      where: { projectId, suiteId },
      _max: { position: true },
    });
    return (agg._max.position ?? -1) + 1;
  }

  // ---- reading ----
  async list(userId: string, projectId: string, q: z.output<typeof C.TestListQuerySchema>) {
    await this.lib.project(userId, projectId, 'content.read');
    const limit = q.limit ?? 50;
    const archived = q.archived ?? 'exclude';
    const where: Prisma.TestCaseWhereInput = {
      projectId,
      ...(archived === 'exclude' && { archivedAt: null }),
      ...(archived === 'only' && { archivedAt: { not: null } }),
      ...(q.status && { status: q.status }),
      ...(q.suiteId && { suiteId: q.suiteId === 'none' ? null : q.suiteId }),
      ...(q.tagId && { tags: { some: { tagId: q.tagId } } }),
      ...(q.q && {
        OR: [
          { name: { contains: q.q, mode: 'insensitive' as const } },
          { description: { contains: q.q, mode: 'insensitive' as const } },
        ],
      }),
    };
    const rows = await this.prisma.testCase.findMany({
      where,
      include: withTags,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map((r) => this.summary(r)),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  private async detail(id: string) {
    const t = await this.prisma.testCase.findUniqueOrThrow({ where: { id }, include: withTags });
    const v = await this.prisma.testVersion.findUniqueOrThrow({
      where: { testCaseId_version: { testCaseId: id, version: t.currentVersion } },
    });
    return { ...this.summary(t), definition: this.read(v.definition) };
  }

  /** For the exporter: the current steps of a test, without an access check (the caller already did one). */
  async detailForExport(id: string) {
    return this.detail(id);
  }

  async get(userId: string, id: string) {
    await this.lib.test(userId, id, 'content.read');
    return this.detail(id);
  }

  // ---- writing ----
  /** Test case names are unique in a project, ignoring case and extra spaces (archived ones too). */
  private async assertNameFree(projectId: string, name: string, exceptId?: string) {
    const rows = await this.prisma.testCase.findMany({
      where: { projectId, ...(exceptId && { id: { not: exceptId } }) },
      select: { name: true },
    });
    assertNameFree(
      name,
      rows.map((r) => r.name),
      'This project already has a test case with that name. Choose a different name.',
    );
  }

  async create(
    userId: string,
    projectId: string,
    input: z.output<typeof C.CreateTestSchema>,
    viaClaude = false,
  ) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    await this.assertNameFree(projectId, input.name);
    await this.assertSuite(projectId, input.suiteId);
    const tagIds = [...new Set(input.tagIds ?? [])];
    await this.assertTags(projectId, tagIds);
    const suiteId = input.suiteId ?? null;
    const definition = this.read(input.definition ?? emptyDefinition());
    await this.assertReferences(projectId, definition);
    const position = await this.nextPosition(projectId, suiteId);
    const test = await this.prisma.$transaction(async (tx) => {
      const t = await tx.testCase.create({
        data: {
          projectId,
          suiteId,
          name: input.name,
          description: input.description ?? null,
          status: input.status ?? 'DRAFT',
          position,
          currentVersion: 1,
          createdById: userId,
          ...(viaClaude ? { createdVia: 'CLAUDE' } : {}),
          ...(input.startSignedIn ? { startSignedIn: true } : {}),
          tags: { create: tagIds.map((tagId) => ({ tagId })) },
        },
      });
      await tx.testVersion.create({
        data: {
          testCaseId: t.id,
          version: 1,
          schemaVersion: CURRENT_SCHEMA_VERSION,
          definition: definition as unknown as Prisma.InputJsonValue,
          note: input.note || 'Created',
          createdById: userId,
        },
      });
      return t;
    });
    await this.audit.record({
      action: 'test.created',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'test',
      resourceId: test.id,
      metadata: { name: test.name },
    });
    return this.detail(test.id);
  }

  async update(userId: string, id: string, input: z.output<typeof C.UpdateTestSchema>) {
    const { test, project } = await this.lib.test(userId, id, 'tests.write', true);
    if (input.name !== undefined && input.name !== test.name) {
      await this.assertNameFree(test.projectId, input.name, id);
    }
    const suiteChanged = input.suiteId !== undefined && input.suiteId !== test.suiteId;
    if (suiteChanged) await this.assertSuite(test.projectId, input.suiteId);
    const tagIds = input.tagIds ? [...new Set(input.tagIds)] : undefined;
    if (tagIds) await this.assertTags(test.projectId, tagIds);
    const position = suiteChanged
      ? await this.nextPosition(test.projectId, input.suiteId ?? null)
      : undefined;
    await this.prisma.$transaction(async (tx) => {
      await tx.testCase.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.status !== undefined && { status: input.status }),
          ...(input.startSignedIn !== undefined && { startSignedIn: input.startSignedIn }),
          ...(suiteChanged && { suiteId: input.suiteId ?? null, position }),
        },
      });
      if (tagIds) {
        await tx.testCaseTag.deleteMany({ where: { testCaseId: id } });
        await tx.testCaseTag.createMany({
          data: tagIds.map((tagId) => ({ testCaseId: id, tagId })),
        });
      }
    });
    await this.audit.record({
      action: 'test.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'test',
      resourceId: id,
      metadata: { fields: Object.keys(input).join(',') },
    });
    const { definition: _definition, ...summary } = await this.detail(id);
    void _definition;
    return summary;
  }

  /** A person looked at a test Claude made and is happy with it. */
  async markReviewed(userId: string, id: string) {
    const { test, project } = await this.lib.test(userId, id, 'tests.write', true);
    if (test.createdVia === 'CLAUDE' && !test.reviewedAt) {
      await this.prisma.testCase.update({ where: { id }, data: { reviewedAt: new Date() } });
      await this.audit.record({
        action: 'test.reviewed',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'test',
        resourceId: id,
        metadata: { name: test.name },
      });
    }
    const { definition: _definition, ...summary } = await this.detail(id);
    void _definition;
    return summary;
  }

  async setArchived(userId: string, id: string, archived: boolean) {
    const { test, project } = await this.lib.test(userId, id, 'tests.write', true);
    await this.prisma.testCase.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
    await this.audit.record({
      action: archived ? 'test.archived' : 'test.unarchived',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'test',
      resourceId: id,
      metadata: { name: test.name },
    });
    const { definition: _definition, ...summary } = await this.detail(id);
    void _definition;
    return summary;
  }

  /** Files (screenshots, traces) of the tests and of all their runs; removed from storage best effort. */
  private async removeFiles(testIds: string[]) {
    const files = await this.prisma.artifact.findMany({
      where: { OR: [{ testCaseId: { in: testIds } }, { run: { testCaseId: { in: testIds } } }] },
      select: { id: true, storageKey: true },
    });
    await this.prisma.artifact.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
    for (const f of files) await this.storage.remove(f.storageKey).catch(() => undefined);
  }

  /** Delete for good, with versions, runs, results and schedules. Callers confirm first. */
  async remove(userId: string, id: string) {
    const { test, project } = await this.lib.test(userId, id, 'tests.write', true);
    await this.removeFiles([id]);
    try {
      await this.prisma.testCase.delete({ where: { id } });
    } catch (e) {
      // A second request (a double click) deleted it first: answer "not found", not a server error.
      if (isRecordNotFound(e)) throw new NotFoundException('That test was not found.');
      throw e;
    }
    await this.audit.record({
      action: 'test.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'test',
      resourceId: id,
      metadata: { name: test.name, projectId: project.id },
    });
  }

  async reorder(userId: string, projectId: string, input: z.output<typeof C.ReorderSchema>) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    const suiteId = input.parentId ?? null;
    const siblings = await this.prisma.testCase.findMany({
      where: { projectId, suiteId },
      select: { id: true },
    });
    const known = new Set(siblings.map((s) => s.id));
    if (
      input.orderedIds.some((x) => !known.has(x)) ||
      new Set(input.orderedIds).size !== input.orderedIds.length
    ) {
      throw new ConflictException(
        'The tests changed while you were arranging them. Reload and try again.',
      );
    }
    await this.prisma.$transaction(
      input.orderedIds.map((id, position) =>
        this.prisma.testCase.update({ where: { id }, data: { position } }),
      ),
    );
  }

  async bulk(userId: string, projectId: string, input: z.output<typeof C.BulkTestsSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    const ids = [...new Set(input.testIds)];
    const found = await this.prisma.testCase.count({ where: { projectId, id: { in: ids } } });
    if (found !== ids.length)
      throw new NotFoundException('Some of the selected tests were not found in this project.');
    const where = { projectId, id: { in: ids } };
    switch (input.action) {
      case 'archive':
      case 'unarchive':
        await this.prisma.testCase.updateMany({
          where,
          data: { archivedAt: input.action === 'archive' ? new Date() : null },
        });
        break;
      case 'delete':
        await this.removeFiles(ids);
        await this.prisma.testCase.deleteMany({ where });
        break;
      case 'setStatus':
        if (!input.status) throw new UnprocessableEntityException('Choose a status.');
        await this.prisma.testCase.updateMany({ where, data: { status: input.status } });
        break;
      case 'setSignedIn':
        if (input.signedIn === undefined)
          throw new UnprocessableEntityException('Choose whether the tests start signed in.');
        await this.prisma.testCase.updateMany({
          where,
          data: { startSignedIn: input.signedIn },
        });
        break;
      case 'move': {
        if (input.suiteId === undefined)
          throw new UnprocessableEntityException('Choose where to move the tests.');
        await this.assertSuite(projectId, input.suiteId);
        const start = await this.nextPosition(projectId, input.suiteId);
        await this.prisma.$transaction(
          ids.map((id, i) =>
            this.prisma.testCase.update({
              where: { id },
              data: { suiteId: input.suiteId ?? null, position: start + i },
            }),
          ),
        );
        break;
      }
      case 'addTag':
      case 'removeTag': {
        if (!input.tagId) throw new UnprocessableEntityException('Choose a tag.');
        await this.assertTags(projectId, [input.tagId]);
        if (input.action === 'addTag') {
          await this.prisma.testCaseTag.createMany({
            data: ids.map((testCaseId) => ({ testCaseId, tagId: input.tagId! })),
            skipDuplicates: true,
          });
        } else {
          await this.prisma.testCaseTag.deleteMany({
            where: { tagId: input.tagId, testCaseId: { in: ids } },
          });
        }
        await this.prisma.testCase.updateMany({ where, data: { updatedAt: new Date() } });
        break;
      }
    }
    await this.audit.record({
      action: 'test.bulk_updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: { action: input.action, count: ids.length },
    });
    return { updated: ids.length };
  }

  // ---- versions ----
  async listVersions(userId: string, id: string) {
    await this.lib.test(userId, id, 'content.read');
    const rows = await this.prisma.testVersion.findMany({
      where: { testCaseId: id },
      orderBy: { version: 'desc' },
    });
    const names = await this.userNames([
      ...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x)),
    ]);
    return { items: rows.map((r) => this.versionWith(r, names)) };
  }

  async getVersion(userId: string, id: string, version: number) {
    await this.lib.test(userId, id, 'content.read');
    const v = await this.prisma.testVersion.findUnique({
      where: { testCaseId_version: { testCaseId: id, version } },
    });
    if (!v) throw new NotFoundException('That version was not found.');
    return { ...(await this.versionShape(v)), definition: this.read(v.definition) };
  }

  /**
   * Adds version N+1. Identical steps add nothing, and a stale `baseVersion` is refused instead of overwriting.
   * Callers check access first (also used by "Organize my tests").
   */
  async addVersion(
    userId: string,
    testId: string,
    definition: TestDefinition,
    note: string | null,
    baseVersion?: number,
  ) {
    const test = await this.prisma.testCase.findUniqueOrThrow({ where: { id: testId } });
    if (baseVersion !== undefined && baseVersion !== test.currentVersion) {
      throw new ConflictException(
        `Someone saved version ${test.currentVersion} while you were editing version ${baseVersion}. Reload the test to see their changes before saving.`,
      );
    }
    const current = await this.prisma.testVersion.findUniqueOrThrow({
      where: { testCaseId_version: { testCaseId: testId, version: test.currentVersion } },
    });
    if (canonicalJson(this.read(current.definition)) === canonicalJson(definition)) {
      return { changed: false, version: await this.versionShape(current) };
    }
    const next = test.currentVersion + 1;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Only one writer can move currentVersion from N to N+1; a second one loses and gets a conflict.
        const won = await tx.testCase.updateMany({
          where: { id: testId, currentVersion: test.currentVersion },
          data: { currentVersion: next },
        });
        if (won.count === 0)
          throw new ConflictException(
            'Someone else saved this test at the same moment. Reload and try again.',
          );
        return tx.testVersion.create({
          data: {
            testCaseId: testId,
            version: next,
            schemaVersion: CURRENT_SCHEMA_VERSION,
            definition: definition as unknown as Prisma.InputJsonValue,
            note,
            createdById: userId,
          },
        });
      });
      return { changed: true, version: await this.versionShape(created) };
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(
          'Someone else saved this test at the same moment. Reload and try again.',
        );
      throw e;
    }
  }

  async saveVersion(userId: string, id: string, input: z.output<typeof C.SaveVersionSchema>) {
    const { project, test } = await this.lib.test(userId, id, 'tests.write', true);
    const definition = this.read(input.definition);
    await this.assertReferences(test.projectId, definition);
    const result = await this.addVersion(
      userId,
      id,
      definition,
      input.note || null,
      input.baseVersion,
    );
    if (result.changed) {
      await this.audit.record({
        action: 'test.version_saved',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'test',
        resourceId: id,
        metadata: { version: result.version.version },
      });
    }
    return result;
  }

  async restoreVersion(userId: string, id: string, version: number) {
    const { project } = await this.lib.test(userId, id, 'tests.write', true);
    const old = await this.prisma.testVersion.findUnique({
      where: { testCaseId_version: { testCaseId: id, version } },
    });
    if (!old) throw new NotFoundException('That version was not found.');
    const result = await this.addVersion(
      userId,
      id,
      this.read(old.definition),
      `Restored from version ${version}`,
    );
    if (result.changed) {
      await this.audit.record({
        action: 'test.version_restored',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'test',
        resourceId: id,
        metadata: { restoredFrom: version, version: result.version.version },
      });
    }
    return result;
  }
}
