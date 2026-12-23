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
  canonicalJson,
  customsUsed,
  emptyDefinition,
  migrateDefinition,
  stepGroupsUsed,
  type Step,
  type StepGroupDefinition,
  type TestDefinition,
} from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';

type GroupRow = {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  archivedAt: Date | null;
  currentVersion: number;
  updatedAt: Date;
};

@Injectable()
export class StepGroupsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Stored definitions are upgraded to the current format when read; groups never carry a data table. */
  read(definition: unknown): StepGroupDefinition {
    try {
      const { dataTableId: _table, dataRows: _rows, ...rest } = migrateDefinition(definition);
      void _table;
      void _rows;
      return rest;
    } catch (e) {
      throw new UnprocessableEntityException(
        e instanceof Error ? e.message : 'This step group cannot be read.',
      );
    }
  }

  private summary(g: GroupRow, stepCount: number) {
    return {
      id: g.id,
      projectId: g.projectId,
      name: g.name,
      description: g.description,
      archived: g.archivedAt !== null,
      currentVersion: g.currentVersion,
      stepCount,
      updatedAt: g.updatedAt.toISOString(),
    };
  }
  private async currentVersionRow(g: GroupRow) {
    return this.prisma.stepGroupVersion.findUniqueOrThrow({
      where: { stepGroupId_version: { stepGroupId: g.id, version: g.currentVersion } },
    });
  }
  private async detail(id: string) {
    const g = await this.prisma.stepGroup.findUniqueOrThrow({ where: { id } });
    const v = await this.currentVersionRow(g);
    const definition = this.read(v.definition);
    return { ...this.summary(g, definition.steps.length), definition };
  }
  private versionShape(
    v: {
      version: number;
      schemaVersion: number;
      note: string | null;
      createdById: string | null;
      createdAt: Date;
    },
    names: Map<string, string>,
  ) {
    return {
      version: v.version,
      schemaVersion: v.schemaVersion,
      note: v.note,
      createdById: v.createdById,
      createdByName: v.createdById ? (names.get(v.createdById) ?? null) : null,
      createdAt: v.createdAt.toISOString(),
    };
  }
  private async names(ids: (string | null)[]) {
    const real = [...new Set(ids.filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: real } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /**
   * A test only points at a custom step or check; it can never carry code. Every pointer must name a
   * published version in this project, so nobody can sneak code in through a saved test.
   */
  async assertCustomUsable(projectId: string, steps: Step[]) {
    const used = customsUsed(steps);
    if (!used.length) return;
    const rows = await this.prisma.customItemVersion.findMany({
      where: {
        OR: used.map((u) => ({ itemId: u.itemId, version: u.version })),
        item: { projectId },
      },
      select: { itemId: true, version: true, status: true },
    });
    for (const u of used) {
      const row = rows.find((r) => r.itemId === u.itemId && r.version === u.version);
      if (!row || row.status !== 'PUBLISHED')
        throw new UnprocessableEntityException(
          'A custom step or check in these steps is not published in this project. Pick it again from the list, or ask an Owner or Admin to publish it.',
        );
    }
  }

  /**
   * Checks that every group a definition uses exists in the project, and that no group
   * ends up running itself, directly or through other groups. `selfId` is the group being saved.
   */
  async assertUsable(projectId: string, steps: Step[], selfId?: string) {
    await this.assertCustomUsable(projectId, steps);
    const direct = stepGroupsUsed(steps);
    if (!direct.length) return;
    const all = await this.prisma.stepGroup.findMany({
      where: { projectId },
      select: { id: true, name: true, currentVersion: true },
    });
    const byId = new Map(all.map((g) => [g.id, g]));
    if (direct.some((id) => !byId.has(id)))
      throw new NotFoundException(
        'One of the step groups in these steps was not found in this project.',
      );
    if (selfId) {
      const seen = new Set<string>();
      const queue = [...direct];
      while (queue.length) {
        const id = queue.pop()!;
        if (id === selfId)
          throw new UnprocessableEntityException(
            'A step group cannot run itself, directly or through other groups. Remove that step.',
          );
        if (seen.has(id)) continue;
        seen.add(id);
        const g = byId.get(id);
        if (!g) continue;
        const v = await this.prisma.stepGroupVersion.findUnique({
          where: { stepGroupId_version: { stepGroupId: id, version: g.currentVersion } },
        });
        if (v) queue.push(...stepGroupsUsed(this.read(v.definition).steps));
      }
    }
  }

  async list(userId: string, projectId: string, q: z.output<typeof C.StepGroupListQuerySchema>) {
    await this.lib.project(userId, projectId, 'content.read');
    const archived = q.archived ?? 'exclude';
    const groups = await this.prisma.stepGroup.findMany({
      where: {
        projectId,
        ...(archived === 'exclude' && { archivedAt: null }),
        ...(archived === 'only' && { archivedAt: { not: null } }),
        ...(q.q && { name: { contains: q.q, mode: 'insensitive' as const } }),
      },
      orderBy: { name: 'asc' },
    });
    const versions = await this.prisma.stepGroupVersion.findMany({
      where: { OR: groups.map((g) => ({ stepGroupId: g.id, version: g.currentVersion })) },
      select: { stepGroupId: true, definition: true },
    });
    const counts = new Map(
      versions.map((v) => [
        v.stepGroupId,
        (v.definition as { steps?: unknown[] }).steps?.length ?? 0,
      ]),
    );
    return { items: groups.map((g) => this.summary(g, counts.get(g.id) ?? 0)) };
  }

  async get(userId: string, id: string) {
    await this.lib.stepGroup(userId, id, 'content.read');
    return this.detail(id);
  }

  async create(userId: string, projectId: string, input: z.output<typeof C.CreateStepGroupSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    const definition = this.read(input.definition ?? emptyDefinition());
    await this.assertUsable(projectId, definition.steps);
    try {
      const g = await this.prisma.$transaction(async (tx) => {
        const created = await tx.stepGroup.create({
          data: {
            projectId,
            name: input.name,
            description: input.description ?? null,
            currentVersion: 1,
            createdById: userId,
          },
        });
        await tx.stepGroupVersion.create({
          data: {
            stepGroupId: created.id,
            version: 1,
            schemaVersion: CURRENT_SCHEMA_VERSION,
            definition: definition as unknown as Prisma.InputJsonValue,
            note: 'Created',
            createdById: userId,
          },
        });
        return created;
      });
      await this.audit.record({
        action: 'step_group.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'step_group',
        resourceId: g.id,
        metadata: { name: g.name },
      });
      return this.detail(g.id);
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException('This project already has a step group with that name.');
      throw e;
    }
  }

  async update(userId: string, id: string, input: z.output<typeof C.UpdateStepGroupSchema>) {
    const { project } = await this.lib.stepGroup(userId, id, 'tests.write', true);
    try {
      await this.prisma.stepGroup.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
        },
      });
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException('This project already has a step group with that name.');
      throw e;
    }
    await this.audit.record({
      action: 'step_group.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'step_group',
      resourceId: id,
      metadata: { fields: Object.keys(input).join(',') },
    });
    const { definition: _d, ...summary } = await this.detail(id);
    void _d;
    return summary;
  }

  async setArchived(userId: string, id: string, archived: boolean) {
    const { group, project } = await this.lib.stepGroup(userId, id, 'tests.write', true);
    await this.prisma.stepGroup.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
    await this.audit.record({
      action: archived ? 'step_group.archived' : 'step_group.unarchived',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'step_group',
      resourceId: id,
      metadata: { name: group.name },
    });
    const { definition: _d, ...summary } = await this.detail(id);
    void _d;
    return summary;
  }

  /**
   * Deletes a group for good, with its history. Refused while any test, or another group, still
   * runs it (in its current version), because removing it would break them. Says which ones.
   */
  async delete(userId: string, id: string) {
    const { group, project } = await this.lib.stepGroup(userId, id, 'tests.write', true);
    const users: string[] = [];
    const tests = await this.prisma.testCase.findMany({
      where: { projectId: group.projectId },
      select: { id: true, name: true, currentVersion: true },
    });
    const versions = await this.prisma.testVersion.findMany({
      where: { OR: tests.map((x) => ({ testCaseId: x.id, version: x.currentVersion })) },
      select: { testCaseId: true, definition: true },
    });
    const byTest = new Map(versions.map((v) => [v.testCaseId, v.definition]));
    for (const x of tests) {
      const def = byTest.get(x.id);
      if (def && stepGroupsUsed(migrateDefinition(def).steps).includes(id)) users.push(x.name);
    }
    const others = await this.prisma.stepGroup.findMany({
      where: { projectId: group.projectId, id: { not: id } },
      select: { id: true, name: true, currentVersion: true },
    });
    const otherVersions = await this.prisma.stepGroupVersion.findMany({
      where: { OR: others.map((g) => ({ stepGroupId: g.id, version: g.currentVersion })) },
      select: { stepGroupId: true, definition: true },
    });
    const otherDef = new Map(otherVersions.map((v) => [v.stepGroupId, v.definition]));
    for (const g of others) {
      const def = otherDef.get(g.id);
      if (def && stepGroupsUsed(this.read(def).steps).includes(id)) users.push(g.name);
    }
    if (users.length > 0) {
      const shown = users.slice(0, 5).join(', ');
      const more = users.length > 5 ? ` and ${users.length - 5} more` : '';
      throw new ConflictException(
        `This test step group is still used by ${shown}${more}. Remove it from them first, then delete it.`,
      );
    }
    await this.prisma.stepGroup.delete({ where: { id } });
    await this.audit.record({
      action: 'step_group.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'step_group',
      resourceId: id,
      metadata: { name: group.name },
    });
  }

  // ---- versions ----
  async listVersions(userId: string, id: string) {
    await this.lib.stepGroup(userId, id, 'content.read');
    const rows = await this.prisma.stepGroupVersion.findMany({
      where: { stepGroupId: id },
      orderBy: { version: 'desc' },
    });
    const names = await this.names(rows.map((r) => r.createdById));
    return { items: rows.map((r) => this.versionShape(r, names)) };
  }

  async getVersion(userId: string, id: string, version: number) {
    await this.lib.stepGroup(userId, id, 'content.read');
    const v = await this.prisma.stepGroupVersion.findUnique({
      where: { stepGroupId_version: { stepGroupId: id, version } },
    });
    if (!v) throw new NotFoundException('That version was not found.');
    const names = await this.names([v.createdById]);
    return { ...this.versionShape(v, names), definition: this.read(v.definition) };
  }

  private async addVersion(
    userId: string,
    id: string,
    definition: StepGroupDefinition,
    note: string | null,
    baseVersion?: number,
  ) {
    const group = await this.prisma.stepGroup.findUniqueOrThrow({ where: { id } });
    if (baseVersion !== undefined && baseVersion !== group.currentVersion) {
      throw new ConflictException(
        `Someone saved version ${group.currentVersion} while you were editing version ${baseVersion}. Reload the step group to see their changes before saving.`,
      );
    }
    const current = await this.currentVersionRow(group);
    const names = await this.names([userId, current.createdById]);
    if (
      canonicalJson(this.read(current.definition) as TestDefinition) ===
      canonicalJson(definition as TestDefinition)
    ) {
      return { changed: false, version: this.versionShape(current, names) };
    }
    await this.assertUsable(group.projectId, definition.steps, id);
    const next = group.currentVersion + 1;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const won = await tx.stepGroup.updateMany({
          where: { id, currentVersion: group.currentVersion },
          data: { currentVersion: next },
        });
        if (won.count === 0)
          throw new ConflictException(
            'Someone else saved this step group at the same moment. Reload and try again.',
          );
        return tx.stepGroupVersion.create({
          data: {
            stepGroupId: id,
            version: next,
            schemaVersion: CURRENT_SCHEMA_VERSION,
            definition: definition as unknown as Prisma.InputJsonValue,
            note,
            createdById: userId,
          },
        });
      });
      return { changed: true, version: this.versionShape(created, names) };
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(
          'Someone else saved this step group at the same moment. Reload and try again.',
        );
      throw e;
    }
  }

  async saveVersion(
    userId: string,
    id: string,
    input: z.output<typeof C.SaveStepGroupVersionSchema>,
  ) {
    const { project } = await this.lib.stepGroup(userId, id, 'tests.write', true);
    const result = await this.addVersion(
      userId,
      id,
      this.read(input.definition),
      input.note || null,
      input.baseVersion,
    );
    if (result.changed) {
      await this.audit.record({
        action: 'step_group.version_saved',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'step_group',
        resourceId: id,
        metadata: { version: result.version.version },
      });
    }
    return result;
  }

  async restoreVersion(userId: string, id: string, version: number) {
    const { project } = await this.lib.stepGroup(userId, id, 'tests.write', true);
    const old = await this.prisma.stepGroupVersion.findUnique({
      where: { stepGroupId_version: { stepGroupId: id, version } },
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
        action: 'step_group.version_restored',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'step_group',
        resourceId: id,
        metadata: { restoredFrom: version, version: result.version.version },
      });
    }
    return result;
  }
}
