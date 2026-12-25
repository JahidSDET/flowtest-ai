import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { PRISMA } from '../common/tokens.js';
import { assertNameFree } from '../common/unique-name.js';
import { LibraryAccess } from './library-access.service.js';

type SuiteRow = {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  position: number;
  ordered: boolean;
  stopOnFailure: boolean;
  loginTestId: string | null;
};

@Injectable()
export class SuitesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private shape(s: SuiteRow, testCount: number) {
    return {
      id: s.id,
      projectId: s.projectId,
      parentId: s.parentId,
      name: s.name,
      position: s.position,
      testCount,
      ordered: s.ordered,
      stopOnFailure: s.stopOnFailure,
      loginTestId: s.loginTestId,
    };
  }

  private async testCount(suiteId: string) {
    return this.prisma.testCase.count({ where: { suiteId, archivedAt: null } });
  }

  async list(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const [rows, counts] = await Promise.all([
      this.prisma.testSuite.findMany({
        where: { projectId },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.testCase.groupBy({
        by: ['suiteId'],
        where: { projectId, archivedAt: null, suiteId: { not: null } },
        _count: true,
      }),
    ]);
    const byId = new Map(counts.map((c) => [c.suiteId, c._count]));
    return { items: rows.map((r) => this.shape(r, byId.get(r.id) ?? 0)) };
  }

  private async nextPosition(projectId: string, parentId: string | null) {
    const agg = await this.prisma.testSuite.aggregate({
      where: { projectId, parentId },
      _max: { position: true },
    });
    return (agg._max.position ?? -1) + 1;
  }

  /** Suite names are unique in a project, ignoring case and extra spaces. */
  private async assertNameFree(projectId: string, name: string, exceptId?: string) {
    const rows = await this.prisma.testSuite.findMany({
      where: { projectId, ...(exceptId && { id: { not: exceptId } }) },
      select: { name: true },
    });
    assertNameFree(
      name,
      rows.map((r) => r.name),
      'This project already has a test suite with that name. Choose a different name.',
    );
  }

  async create(userId: string, projectId: string, input: z.output<typeof C.CreateSuiteSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    // Suites are flat: they hold tests, never other suites, so any parentId sent is ignored.
    const parentId = null;
    await this.assertNameFree(projectId, input.name);
    const suite = await this.prisma.testSuite.create({
      data: {
        projectId,
        parentId,
        name: input.name,
        position: await this.nextPosition(projectId, parentId),
      },
    });
    await this.audit.record({
      action: 'suite.created',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'suite',
      resourceId: suite.id,
      metadata: { name: suite.name },
    });
    return this.shape(suite, 0);
  }

  async update(userId: string, id: string, input: z.output<typeof C.UpdateSuiteSchema>) {
    const { suite, project } = await this.lib.suite(userId, id, 'tests.write');
    if (input.name !== undefined && input.name !== suite.name) {
      await this.assertNameFree(suite.projectId, input.name, id);
    }
    if (input.loginTestId) {
      const test = await this.prisma.testCase.findFirst({
        where: { id: input.loginTestId, suiteId: id, archivedAt: null },
        select: { id: true },
      });
      if (!test)
        throw new UnprocessableEntityException(
          'The sign-in test must be a test inside this suite. Move the test into the suite first.',
        );
    }
    const updated = await this.prisma.testSuite.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.ordered !== undefined && { ordered: input.ordered }),
        ...(input.stopOnFailure !== undefined && { stopOnFailure: input.stopOnFailure }),
        ...(input.loginTestId !== undefined && { loginTestId: input.loginTestId }),
      },
    });
    await this.audit.record({
      action: 'suite.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'suite',
      resourceId: id,
      metadata: { fields: Object.keys(input).join(',') },
    });
    return this.shape(updated, await this.testCount(id));
  }

  /** Tests and suites inside move up one level, so nothing is lost when a folder goes. */
  async delete(userId: string, id: string) {
    const { suite, project } = await this.lib.suite(userId, id, 'tests.write');
    await this.prisma.$transaction(async (tx) => {
      await tx.testSuite.updateMany({
        where: { parentId: id },
        data: { parentId: suite.parentId },
      });
      await tx.testCase.updateMany({ where: { suiteId: id }, data: { suiteId: suite.parentId } });
      await tx.testSuite.delete({ where: { id } });
    });
    await this.audit.record({
      action: 'suite.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'suite',
      resourceId: id,
      metadata: { name: suite.name },
    });
  }

  async reorder(userId: string, projectId: string, input: z.output<typeof C.ReorderSchema>) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    const parentId = input.parentId ?? null;
    const siblings = await this.prisma.testSuite.findMany({
      where: { projectId, parentId },
      select: { id: true },
    });
    const known = new Set(siblings.map((s) => s.id));
    if (
      input.orderedIds.some((x) => !known.has(x)) ||
      new Set(input.orderedIds).size !== input.orderedIds.length
    ) {
      throw new ConflictException(
        'The suites changed while you were arranging them. Reload and try again.',
      );
    }
    await this.prisma.$transaction(
      input.orderedIds.map((id, position) =>
        this.prisma.testSuite.update({ where: { id }, data: { position } }),
      ),
    );
  }

  // ---- tags ----
  async listTags(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.tag.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
    return { items: rows.map((t) => ({ id: t.id, name: t.name, color: t.color })) };
  }

  async createTag(userId: string, projectId: string, input: z.output<typeof C.CreateTagSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    const same = await this.prisma.tag.findFirst({
      where: { projectId, name: { equals: input.name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (same) throw new ConflictException('This project already has a tag with that name.');
    try {
      const tag = await this.prisma.tag.create({
        data: { projectId, name: input.name, ...(input.color && { color: input.color }) },
      });
      await this.audit.record({
        action: 'tag.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'tag',
        resourceId: tag.id,
        metadata: { name: tag.name },
      });
      return { id: tag.id, name: tag.name, color: tag.color };
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException('This project already has a tag with that name.');
      throw e;
    }
  }

  async deleteTag(userId: string, id: string) {
    const { tag, project } = await this.lib.tag(userId, id, 'tests.write');
    await this.prisma.tag.delete({ where: { id } });
    await this.audit.record({
      action: 'tag.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'tag',
      resourceId: id,
      metadata: { name: tag.name },
    });
  }
}
