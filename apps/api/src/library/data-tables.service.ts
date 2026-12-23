import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { Prisma, PrismaClient } from '@flowtest/db';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { PRISMA } from '../common/tokens.js';
import { ConflictException } from '@nestjs/common';
import { parseTable } from './data-import.js';
import { LibraryAccess } from './library-access.service.js';

type Row = Record<string, string>;
type UsedBy = { id: string; name: string; archived: boolean };
type TableRow = {
  id: string;
  projectId: string;
  name: string;
  columns: unknown;
  rows: unknown;
  updatedAt: Date;
};

/** Keeps only the table's own columns and fills gaps with empty text, so every row has every column. */
function normalizeRows(columns: string[], rows: Row[]): Row[] {
  return rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? ''])));
}

@Injectable()
export class DataTablesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * The tests that use each table. The link lives in the test's newest version, so it is read from
   * there and can never be out of step with what the test really does.
   */
  private async usedBy(projectId: string): Promise<Map<string, UsedBy[]>> {
    const rows = await this.prisma.$queryRaw<(UsedBy & { tableId: string })[]>`
      SELECT t."id", t."name", t."archivedAt" IS NOT NULL AS "archived",
             v."definition"->>'dataTableId' AS "tableId"
      FROM "TestCase" t
      JOIN "TestVersion" v ON v."testCaseId" = t."id" AND v."version" = t."currentVersion"
      WHERE t."projectId" = ${projectId} AND v."definition"->>'dataTableId' IS NOT NULL
      ORDER BY t."name"`;
    const map = new Map<string, UsedBy[]>();
    for (const { tableId, ...test } of rows) map.set(tableId, [...(map.get(tableId) ?? []), test]);
    return map;
  }

  private summary(t: TableRow, usedBy: UsedBy[]) {
    const rows = t.rows as Row[];
    return {
      id: t.id,
      projectId: t.projectId,
      name: t.name,
      columns: t.columns as string[],
      rowCount: rows.length,
      usedBy,
      updatedAt: t.updatedAt.toISOString(),
    };
  }
  private async detail(t: TableRow) {
    const usedBy = (await this.usedBy(t.projectId)).get(t.id) ?? [];
    return { ...this.summary(t, usedBy), rows: t.rows as Row[] };
  }
  private nameTaken(): never {
    throw new ConflictException('This project already has a data table with that name.');
  }

  async list(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.dataTable.findMany({
      where: { projectId },
      orderBy: { name: 'asc' },
    });
    const usedBy = await this.usedBy(projectId);
    return { items: rows.map((r) => this.summary(r, usedBy.get(r.id) ?? [])) };
  }

  async get(userId: string, id: string) {
    const { table } = await this.lib.dataTable(userId, id, 'content.read');
    return this.detail(table);
  }

  async create(userId: string, projectId: string, input: z.output<typeof C.CreateDataTableSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    try {
      const t = await this.prisma.dataTable.create({
        data: {
          projectId,
          name: input.name,
          columns: input.columns as Prisma.InputJsonValue,
          rows: normalizeRows(input.columns, input.rows) as Prisma.InputJsonValue,
        },
      });
      await this.audit.record({
        action: 'data_table.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'data_table',
        resourceId: t.id,
        metadata: { name: t.name, rows: input.rows.length },
      });
      return this.detail(t);
    } catch (e) {
      if (isUniqueViolation(e)) this.nameTaken();
      throw e;
    }
  }

  /** Reads the file once and stores its rows in a new table; runs use the table, never the file. */
  async importFile(
    userId: string,
    projectId: string,
    input: z.output<typeof C.ImportDataTableSchema>,
  ) {
    const parsed = await parseTable(input.format, input.content, input.sheet);
    const t = await this.create(userId, projectId, {
      name: input.name,
      columns: parsed.columns,
      rows: parsed.rows,
    });
    return { ...t, notes: parsed.notes };
  }

  async update(userId: string, id: string, input: z.output<typeof C.UpdateDataTableSchema>) {
    const { table, project } = await this.lib.dataTable(userId, id, 'tests.write', true);
    const columns = input.columns ?? (table.columns as string[]);
    const rows = normalizeRows(columns, input.rows ?? (table.rows as Row[]));
    try {
      const t = await this.prisma.dataTable.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          columns: columns as Prisma.InputJsonValue,
          rows: rows as Prisma.InputJsonValue,
        },
      });
      await this.audit.record({
        action: 'data_table.updated',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'data_table',
        resourceId: id,
        metadata: { name: t.name, rows: rows.length },
      });
      return this.detail(t);
    } catch (e) {
      if (isUniqueViolation(e)) this.nameTaken();
      throw e;
    }
  }

  async delete(userId: string, id: string, force = false) {
    const { table, project } = await this.lib.dataTable(userId, id, 'tests.write', true);
    const usedBy = (await this.usedBy(table.projectId)).get(id) ?? [];
    if (usedBy.length > 0 && !force) {
      const names = usedBy.slice(0, 5).map((x) => `"${x.name}"`);
      if (usedBy.length > 5) names.push(`${usedBy.length - 5} more`);
      throw new ConflictException(
        `This data table is used by ${usedBy.length === 1 ? '1 test' : `${usedBy.length} tests`}: ${names.join(', ')}. Choose another table in those tests first, or confirm that you want to delete it anyway.`,
      );
    }
    await this.prisma.dataTable.delete({ where: { id } });
    await this.audit.record({
      action: 'data_table.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'data_table',
      resourceId: id,
      metadata: { name: table.name, testsUsingIt: usedBy.length },
    });
  }
}
