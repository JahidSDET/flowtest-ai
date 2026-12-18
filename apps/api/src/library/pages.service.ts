import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { Prisma, PrismaClient } from '@flowtest/db';
import {
  CURRENT_SCHEMA_VERSION,
  TargetSchema,
  elementsUsed,
  type ElementLibrary,
  type Target,
} from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';

type PageRow = {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  kind: string;
  urlPatterns: unknown;
  archivedAt: Date | null;
  updatedAt: Date;
};
type ElementRow = {
  id: string;
  pageId: string;
  name: string;
  description: string | null;
  archivedAt: Date | null;
  currentVersion: number;
  updatedAt: Date;
};

const PAGE_TAKEN = 'This project already has a page with that name.';
const ELEMENT_TAKEN = 'This page already has an element with that name.';
const SAVED_ELSEWHERE = 'Someone else saved this element at the same moment. Reload and try again.';

/** Pages, shared components and their elements (Phase 4 page objects). Nothing else reads them yet. */
@Injectable()
export class PagesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private pageSummary(p: PageRow, elementCount: number) {
    return {
      id: p.id,
      projectId: p.projectId,
      name: p.name,
      description: p.description,
      kind: p.kind === 'COMPONENT' ? ('COMPONENT' as const) : ('PAGE' as const),
      urlPatterns: Array.isArray(p.urlPatterns) ? (p.urlPatterns as string[]) : [],
      archived: p.archivedAt !== null,
      elementCount,
      updatedAt: p.updatedAt.toISOString(),
    };
  }
  private elementSummary(e: ElementRow) {
    return {
      id: e.id,
      pageId: e.pageId,
      name: e.name,
      description: e.description,
      archived: e.archivedAt !== null,
      currentVersion: e.currentVersion,
      updatedAt: e.updatedAt.toISOString(),
    };
  }
  /** A stored target is checked on the way out so a bad row gives a clear message, not a crash. */
  private readTarget(raw: unknown): Target {
    const r = TargetSchema.safeParse(raw);
    if (!r.success)
      throw new ConflictException('The saved locators of this element are not valid.');
    return r.data;
  }
  private async names(ids: (string | null)[]) {
    const real = [...new Set(ids.filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: real } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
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
  private async elementDetail(id: string) {
    const e = await this.prisma.pageElement.findUniqueOrThrow({ where: { id } });
    const v = await this.prisma.elementVersion.findUniqueOrThrow({
      where: { elementId_version: { elementId: id, version: e.currentVersion } },
    });
    return { ...this.elementSummary(e), target: this.readTarget(v.target) };
  }
  private async pageDetail(id: string) {
    const p = await this.prisma.page.findUniqueOrThrow({ where: { id } });
    const rows = await this.prisma.pageElement.findMany({
      where: { pageId: id },
      orderBy: { name: 'asc' },
    });
    const versions = await this.prisma.elementVersion.findMany({
      where: { OR: rows.map((e) => ({ elementId: e.id, version: e.currentVersion })) },
    });
    const byElement = new Map(versions.map((v) => [v.elementId, v.target]));
    const elements = rows.map((e) => ({
      ...this.elementSummary(e),
      target: this.readTarget(byElement.get(e.id)),
    }));
    const active = rows.filter((e) => e.archivedAt === null).length;
    return { ...this.pageSummary(p, active), elements };
  }
  private async pageSummaryById(id: string) {
    const p = await this.prisma.page.findUniqueOrThrow({ where: { id } });
    const n = await this.prisma.pageElement.count({ where: { pageId: id, archivedAt: null } });
    return this.pageSummary(p, n);
  }

  /** The current locators of the given elements, for resolving steps at export time. Same project only. */
  async library(projectId: string, ids: string[]): Promise<ElementLibrary> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.pageElement.findMany({
      where: { id: { in: ids }, page: { projectId } },
      include: { page: { select: { name: true, archivedAt: true } } },
    });
    const versions = await this.prisma.elementVersion.findMany({
      where: { OR: rows.map((e) => ({ elementId: e.id, version: e.currentVersion })) },
    });
    const byEl = new Map(versions.map((v) => [v.elementId, v.target]));
    return new Map(
      rows.map((e) => [
        e.id,
        {
          id: e.id,
          name: e.name,
          pageName: e.page.name,
          archived: e.archivedAt !== null || e.page.archivedAt !== null,
          version: e.currentVersion,
          target: this.readTarget(byEl.get(e.id)),
        },
      ]),
    );
  }

  /**
   * Which tests and step groups use each element, from their latest versions only. Reads stored JSON
   * tolerantly (a definition from a newer format simply counts as using nothing).
   */
  private async usageMap(projectId: string) {
    const out = new Map<string, { tests: Map<string, string>; groups: Map<string, string> }>();
    const bucket = (id: string) => {
      let b = out.get(id);
      if (!b) out.set(id, (b = { tests: new Map(), groups: new Map() }));
      return b;
    };
    const stepsOf = (def: unknown) =>
      (def as { steps?: Parameters<typeof elementsUsed>[0] } | null)?.steps ?? [];
    const tests = await this.prisma.testCase.findMany({
      where: { projectId, archivedAt: null },
      select: { id: true, name: true, currentVersion: true },
    });
    const tv = await this.prisma.testVersion.findMany({
      where: { OR: tests.map((x) => ({ testCaseId: x.id, version: x.currentVersion })) },
      select: { testCaseId: true, definition: true },
    });
    const testName = new Map(tests.map((x) => [x.id, x.name]));
    for (const v of tv)
      for (const e of elementsUsed(stepsOf(v.definition)))
        bucket(e).tests.set(v.testCaseId, testName.get(v.testCaseId) ?? '');
    const groups = await this.prisma.stepGroup.findMany({
      where: { projectId, archivedAt: null },
      select: { id: true, name: true, currentVersion: true },
    });
    const gv = await this.prisma.stepGroupVersion.findMany({
      where: { OR: groups.map((x) => ({ stepGroupId: x.id, version: x.currentVersion })) },
      select: { stepGroupId: true, definition: true },
    });
    const groupName = new Map(groups.map((x) => [x.id, x.name]));
    for (const v of gv)
      for (const e of elementsUsed(stepsOf(v.definition)))
        bucket(e).groups.set(v.stepGroupId, groupName.get(v.stepGroupId) ?? '');
    return out;
  }

  async listElements(
    userId: string,
    projectId: string,
    q: z.output<typeof C.ElementListQuerySchema>,
  ) {
    await this.lib.project(userId, projectId, 'content.read');
    const archived = q.archived ?? 'exclude';
    const rows = await this.prisma.pageElement.findMany({
      where: {
        page: { projectId },
        ...(archived === 'exclude' && { archivedAt: null, page: { projectId, archivedAt: null } }),
        ...(archived === 'only' && { archivedAt: { not: null } }),
      },
      include: { page: true },
      orderBy: [{ page: { name: 'asc' } }, { name: 'asc' }],
    });
    const versions = await this.prisma.elementVersion.findMany({
      where: { OR: rows.map((e) => ({ elementId: e.id, version: e.currentVersion })) },
    });
    const byEl = new Map(versions.map((v) => [v.elementId, v.target]));
    const usage = await this.usageMap(projectId);
    return {
      items: rows.map((e) => {
        const u = usage.get(e.id);
        return {
          ...this.elementSummary(e),
          target: this.readTarget(byEl.get(e.id)),
          pageName: e.page.name,
          pageKind: e.page.kind === 'COMPONENT' ? ('COMPONENT' as const) : ('PAGE' as const),
          pageArchived: e.page.archivedAt !== null,
          usedBy: (u?.tests.size ?? 0) + (u?.groups.size ?? 0),
        };
      }),
    };
  }

  async usage(userId: string, id: string) {
    const { page } = await this.lib.element(userId, id, 'content.read');
    const u = (await this.usageMap(page.projectId)).get(id);
    const list = (m?: Map<string, string>) =>
      [...(m ?? [])]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    return { tests: list(u?.tests), stepGroups: list(u?.groups) };
  }

  /** Active pages with their active elements and current locators, for the page-object export. */
  async exportPages(projectId: string) {
    const pages = await this.prisma.page.findMany({
      where: { projectId, archivedAt: null },
      orderBy: { name: 'asc' },
      include: { elements: { where: { archivedAt: null }, orderBy: { name: 'asc' } } },
    });
    const els = pages.flatMap((p) => p.elements);
    const versions = await this.prisma.elementVersion.findMany({
      where: { OR: els.map((e) => ({ elementId: e.id, version: e.currentVersion })) },
    });
    const byEl = new Map(versions.map((v) => [v.elementId, v.target]));
    return pages.map((p) => ({
      id: p.id,
      name: p.name,
      elements: p.elements.map((e) => ({
        id: e.id,
        name: e.name,
        target: this.readTarget(byEl.get(e.id)),
      })),
    }));
  }

  // ---- pages ----
  async list(userId: string, projectId: string, q: z.output<typeof C.PageListQuerySchema>) {
    await this.lib.project(userId, projectId, 'content.read');
    const archived = q.archived ?? 'exclude';
    const pages = await this.prisma.page.findMany({
      where: {
        projectId,
        ...(archived === 'exclude' && { archivedAt: null }),
        ...(archived === 'only' && { archivedAt: { not: null } }),
        ...(q.q && { name: { contains: q.q, mode: 'insensitive' as const } }),
      },
      orderBy: { name: 'asc' },
    });
    const counts = await this.prisma.pageElement.groupBy({
      by: ['pageId'],
      where: { pageId: { in: pages.map((p) => p.id) }, archivedAt: null },
      _count: { _all: true },
    });
    const byPage = new Map(counts.map((c) => [c.pageId, c._count._all]));
    return { items: pages.map((p) => this.pageSummary(p, byPage.get(p.id) ?? 0)) };
  }

  async getPage(userId: string, id: string) {
    await this.lib.page(userId, id, 'content.read');
    return this.pageDetail(id);
  }

  async createPage(userId: string, projectId: string, input: z.output<typeof C.CreatePageSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    try {
      const page = await this.prisma.page.create({
        data: {
          projectId,
          name: input.name,
          description: input.description ?? null,
          kind: input.kind ?? 'PAGE',
          urlPatterns: (input.urlPatterns ?? []) as Prisma.InputJsonValue,
          createdById: userId,
        },
      });
      await this.audit.record({
        action: 'page.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'page',
        resourceId: page.id,
        metadata: { name: page.name },
      });
      return this.pageDetail(page.id);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(PAGE_TAKEN);
      throw e;
    }
  }

  async updatePage(userId: string, id: string, input: z.output<typeof C.UpdatePageSchema>) {
    const { project } = await this.lib.page(userId, id, 'tests.write', true);
    try {
      await this.prisma.page.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.kind !== undefined && { kind: input.kind }),
          ...(input.urlPatterns !== undefined && {
            urlPatterns: input.urlPatterns as Prisma.InputJsonValue,
          }),
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(PAGE_TAKEN);
      throw e;
    }
    await this.audit.record({
      action: 'page.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'page',
      resourceId: id,
      metadata: { fields: Object.keys(input).join(',') },
    });
    return this.pageSummaryById(id);
  }

  async setPageArchived(userId: string, id: string, archived: boolean) {
    const { page, project } = await this.lib.page(userId, id, 'tests.write', true);
    await this.prisma.page.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
    await this.audit.record({
      action: archived ? 'page.archived' : 'page.unarchived',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'page',
      resourceId: id,
      metadata: { name: page.name },
    });
    return this.pageSummaryById(id);
  }

  // ---- elements ----
  async getElement(userId: string, id: string) {
    await this.lib.element(userId, id, 'content.read');
    return this.elementDetail(id);
  }

  async createElement(
    userId: string,
    pageId: string,
    input: z.output<typeof C.CreateElementSchema>,
  ) {
    const { project } = await this.lib.page(userId, pageId, 'tests.write', true);
    try {
      const el = await this.prisma.$transaction(async (tx) => {
        const created = await tx.pageElement.create({
          data: {
            pageId,
            name: input.name,
            description: input.description ?? null,
            currentVersion: 1,
            createdById: userId,
          },
        });
        await tx.elementVersion.create({
          data: {
            elementId: created.id,
            version: 1,
            schemaVersion: CURRENT_SCHEMA_VERSION,
            target: input.target as unknown as Prisma.InputJsonValue,
            note: 'Created',
            createdById: userId,
          },
        });
        return created;
      });
      await this.audit.record({
        action: 'element.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'element',
        resourceId: el.id,
        metadata: { name: el.name, pageId },
      });
      return this.elementDetail(el.id);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(ELEMENT_TAKEN);
      throw e;
    }
  }

  async updateElement(userId: string, id: string, input: z.output<typeof C.UpdateElementSchema>) {
    const { project } = await this.lib.element(userId, id, 'tests.write', true);
    try {
      await this.prisma.pageElement.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(ELEMENT_TAKEN);
      throw e;
    }
    await this.audit.record({
      action: 'element.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'element',
      resourceId: id,
      metadata: { fields: Object.keys(input).join(',') },
    });
    const { target: _t, ...summary } = await this.elementDetail(id);
    void _t;
    return summary;
  }

  async setElementArchived(userId: string, id: string, archived: boolean) {
    const { element, project } = await this.lib.element(userId, id, 'tests.write', true);
    await this.prisma.pageElement.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
    await this.audit.record({
      action: archived ? 'element.archived' : 'element.unarchived',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'element',
      resourceId: id,
      metadata: { name: element.name },
    });
    const { target: _t, ...summary } = await this.elementDetail(id);
    void _t;
    return summary;
  }

  /** Deletes an element for good. Tests that still use it fail with a clear message until they point at another element. */
  async deleteElement(userId: string, id: string) {
    const { element, project } = await this.lib.element(userId, id, 'tests.write', true);
    await this.prisma.pageElement.delete({ where: { id } });
    await this.audit.record({
      action: 'element.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'element',
      resourceId: id,
      metadata: { name: element.name },
    });
  }

  // ---- element versions ----
  async listVersions(userId: string, id: string) {
    await this.lib.element(userId, id, 'content.read');
    const rows = await this.prisma.elementVersion.findMany({
      where: { elementId: id },
      orderBy: { version: 'desc' },
    });
    const names = await this.names(rows.map((r) => r.createdById));
    return { items: rows.map((r) => this.versionShape(r, names)) };
  }

  async getVersion(userId: string, id: string, version: number) {
    await this.lib.element(userId, id, 'content.read');
    const v = await this.prisma.elementVersion.findUnique({
      where: { elementId_version: { elementId: id, version } },
    });
    if (!v) throw new NotFoundException('That version was not found.');
    const names = await this.names([v.createdById]);
    return { ...this.versionShape(v, names), target: this.readTarget(v.target) };
  }

  private async addVersion(
    userId: string,
    id: string,
    target: Target,
    note: string | null,
    baseVersion?: number,
  ) {
    const el = await this.prisma.pageElement.findUniqueOrThrow({ where: { id } });
    if (baseVersion !== undefined && baseVersion !== el.currentVersion) {
      throw new ConflictException(
        `Someone saved version ${el.currentVersion} while you were editing version ${baseVersion}. Reload the element to see their changes before saving.`,
      );
    }
    const current = await this.prisma.elementVersion.findUniqueOrThrow({
      where: { elementId_version: { elementId: id, version: el.currentVersion } },
    });
    const names = await this.names([userId, current.createdById]);
    if (JSON.stringify(this.readTarget(current.target)) === JSON.stringify(target)) {
      return { changed: false, version: this.versionShape(current, names) };
    }
    const next = el.currentVersion + 1;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const won = await tx.pageElement.updateMany({
          where: { id, currentVersion: el.currentVersion },
          data: { currentVersion: next },
        });
        if (won.count === 0) throw new ConflictException(SAVED_ELSEWHERE);
        return tx.elementVersion.create({
          data: {
            elementId: id,
            version: next,
            schemaVersion: CURRENT_SCHEMA_VERSION,
            target: target as unknown as Prisma.InputJsonValue,
            note,
            createdById: userId,
          },
        });
      });
      return { changed: true, version: this.versionShape(created, names) };
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(SAVED_ELSEWHERE);
      throw e;
    }
  }

  async saveVersion(
    userId: string,
    id: string,
    input: z.output<typeof C.SaveElementVersionSchema>,
  ) {
    const { project } = await this.lib.element(userId, id, 'tests.write', true);
    const result = await this.addVersion(
      userId,
      id,
      input.target,
      input.note || null,
      input.baseVersion,
    );
    if (result.changed) {
      await this.audit.record({
        action: 'element.version_saved',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'element',
        resourceId: id,
        metadata: { version: result.version.version },
      });
    }
    return result;
  }

  async restoreVersion(userId: string, id: string, version: number) {
    const { project } = await this.lib.element(userId, id, 'tests.write', true);
    const old = await this.prisma.elementVersion.findUnique({
      where: { elementId_version: { elementId: id, version } },
    });
    if (!old) throw new NotFoundException('That version was not found.');
    const result = await this.addVersion(
      userId,
      id,
      this.readTarget(old.target),
      `Restored from version ${version}`,
    );
    if (result.changed) {
      await this.audit.record({
        action: 'element.version_restored',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'element',
        resourceId: id,
        metadata: { restoredFrom: version, version: result.version.version },
      });
    }
    return result;
  }
}
