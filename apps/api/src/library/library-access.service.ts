import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Action } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { AccessService } from '../accounts/access.service.js';
import { PRISMA } from '../common/tokens.js';

/**
 * Finds a project-owned thing and checks the caller's role in the organization that owns it.
 * A missing thing and one in another organization both answer 404, so IDs cannot be probed.
 */
@Injectable()
export class LibraryAccess {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  /** `writable` also refuses changes to an archived project. */
  async project(userId: string, projectId: string, action: Action, writable = false) {
    const msg = 'That project was not found.';
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, project.organizationId, action, msg);
    if (writable && project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { project, membership: m };
  }

  async environment(userId: string, id: string, action: Action) {
    const msg = 'That environment was not found.';
    const env = await this.prisma.environment.findUnique({
      where: { id },
      include: { project: true },
    });
    if (!env) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, env.project.organizationId, action, msg);
    if (env.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { env, project: env.project, membership: m };
  }

  async variable(userId: string, id: string, action: Action) {
    const msg = 'That variable was not found.';
    const variable = await this.prisma.variable.findUnique({
      where: { id },
      include: { project: true, environment: true },
    });
    if (!variable) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(
      userId,
      variable.project.organizationId,
      action,
      msg,
    );
    if (variable.project.archivedAt && action !== 'secrets.view') {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { variable, project: variable.project, membership: m };
  }

  async suite(userId: string, id: string, action: Action, writable = true) {
    const msg = 'That suite was not found.';
    const suite = await this.prisma.testSuite.findUnique({
      where: { id },
      include: { project: true },
    });
    if (!suite) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, suite.project.organizationId, action, msg);
    if (writable && suite.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { suite, project: suite.project, membership: m };
  }

  async tag(userId: string, id: string, action: Action) {
    const msg = 'That tag was not found.';
    const tag = await this.prisma.tag.findUnique({ where: { id }, include: { project: true } });
    if (!tag) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, tag.project.organizationId, action, msg);
    if (tag.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { tag, project: tag.project, membership: m };
  }

  async test(userId: string, id: string, action: Action, writable = false) {
    const msg = 'That test was not found.';
    const test = await this.prisma.testCase.findUnique({
      where: { id },
      include: { project: true },
    });
    if (!test) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, test.project.organizationId, action, msg);
    if (writable && test.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { test, project: test.project, membership: m };
  }

  async stepGroup(userId: string, id: string, action: Action, writable = false) {
    const msg = 'That step group was not found.';
    const group = await this.prisma.stepGroup.findUnique({
      where: { id },
      include: { project: true },
    });
    if (!group) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, group.project.organizationId, action, msg);
    if (writable && group.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { group, project: group.project, membership: m };
  }

  async page(userId: string, id: string, action: Action, writable = false) {
    const msg = 'That page was not found.';
    const page = await this.prisma.page.findUnique({ where: { id }, include: { project: true } });
    if (!page) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, page.project.organizationId, action, msg);
    if (writable && page.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { page, project: page.project, membership: m };
  }

  async element(userId: string, id: string, action: Action, writable = false) {
    const msg = 'That element was not found.';
    const element = await this.prisma.pageElement.findUnique({
      where: { id },
      include: { page: { include: { project: true } } },
    });
    if (!element) throw new NotFoundException(msg);
    const project = element.page.project;
    const m = await this.access.requireRoleFor(userId, project.organizationId, action, msg);
    if (writable && project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { element, page: element.page, project, membership: m };
  }

  async dataTable(userId: string, id: string, action: Action, writable = false) {
    const msg = 'That data table was not found.';
    const table = await this.prisma.dataTable.findUnique({
      where: { id },
      include: { project: true },
    });
    if (!table) throw new NotFoundException(msg);
    const m = await this.access.requireRoleFor(userId, table.project.organizationId, action, msg);
    if (writable && table.project.archivedAt) {
      throw new ConflictException('This project is archived. Unarchive it to make changes.');
    }
    return { table, project: table.project, membership: m };
  }
}
