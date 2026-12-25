import { healthOf, projectHealth } from './project-health.js';
import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import type { SecretBox, StorageDriver } from '@flowtest/server-kit';
import { createSampleProject } from '../accounts/sample-project.js';
import { AccessService } from '../accounts/access.service.js';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { assertNameFree } from '../common/unique-name.js';
import { PRISMA, SECRET_BOX, STORAGE } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { assertBrowser, assertPhoneBrowser } from './run-browsers.js';
import { seedProjectDefaults } from './project-defaults.js';

type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  archivedAt: Date | null;
  createdAt: Date;
  defaultBrowser: string;
  defaultViewport: string;
  captureScreenshots: boolean;
  recordPassedVideo: boolean;
  selfHealing: string;
  testIdAttribute: string;
  storeApiBodies: boolean;
  signInTestId: string | null;
  updatedAt: Date;
};

const NAME_TAKEN = 'A project with that name already exists. Choose a different name.';

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
  ) {}

  private async counts(projectIds: string[]) {
    const [tests, envs] = await Promise.all([
      this.prisma.testCase.groupBy({
        by: ['projectId'],
        where: { projectId: { in: projectIds }, archivedAt: null },
        _count: true,
      }),
      this.prisma.environment.groupBy({
        by: ['projectId'],
        where: { projectId: { in: projectIds } },
        _count: true,
      }),
    ]);
    return {
      tests: new Map(tests.map((r) => [r.projectId, r._count])),
      envs: new Map(envs.map((r) => [r.projectId, r._count])),
      health: await projectHealth(this.prisma, projectIds),
    };
  }

  private shape(
    p: ProjectRow,
    c: {
      tests: Map<string, number>;
      envs: Map<string, number>;
      health: Map<string, ReturnType<typeof healthOf>>;
    },
  ): z.output<typeof C.ProjectSchema> {
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      kind: p.kind === 'API' ? 'API' : 'UI',
      archived: p.archivedAt !== null,
      testCount: c.tests.get(p.id) ?? 0,
      environmentCount: c.envs.get(p.id) ?? 0,
      health: c.health.get(p.id)?.health ?? 'NO_RUNS',
      passRate: c.health.get(p.id)?.passRate ?? null,
      defaultBrowser: p.defaultBrowser as C.BrowserName,
      defaultViewport: p.defaultViewport as C.Viewport,
      captureScreenshots: p.captureScreenshots,
      recordPassedVideo: p.recordPassedVideo,
      selfHealing: p.selfHealing as 'off' | 'suggest' | 'heal',
      testIdAttribute: p.testIdAttribute,
      storeApiBodies: p.storeApiBodies,
      signInTestId: p.signInTestId,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async one(p: ProjectRow) {
    return this.shape(p, await this.counts([p.id]));
  }

  /** `token` is set for API tokens: they see only their own organization and, if limited, their projects. */
  async list(
    userId: string,
    q: z.output<typeof C.ProjectListQuerySchema>,
    token?: { organizationId: string; projectIds: string[] },
  ) {
    const m = await this.access.organizationOf(userId);
    if (token && token.organizationId !== m.organizationId) return { items: [] };
    const status = q.status ?? 'active';
    const rows = await this.prisma.project.findMany({
      where: {
        organizationId: m.organizationId,
        ...(token && token.projectIds.length > 0 && { id: { in: token.projectIds } }),
        ...(status === 'active' && { archivedAt: null }),
        ...(status === 'archived' && { archivedAt: { not: null } }),
        ...(q.q && { name: { contains: q.q, mode: 'insensitive' as const } }),
      },
      orderBy: { name: 'asc' },
    });
    const c = await this.counts(rows.map((r) => r.id));
    return { items: rows.map((r) => this.shape(r, c)) };
  }

  async get(userId: string, projectId: string) {
    const { project } = await this.lib.project(userId, projectId, 'content.read');
    return this.one(project);
  }

  /** Project names are unique in the organization, ignoring case and extra spaces (archived ones too). */
  private async assertNameFree(organizationId: string, name: string, exceptId?: string) {
    const rows = await this.prisma.project.findMany({
      where: { organizationId, ...(exceptId && { id: { not: exceptId } }) },
      select: { name: true },
    });
    assertNameFree(
      name,
      rows.map((r) => r.name),
      NAME_TAKEN,
    );
  }

  async create(userId: string, input: z.output<typeof C.CreateProjectSchema>) {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'projects.write');
    await this.assertNameFree(m.organizationId, input.name);
    try {
      const project = await this.prisma.$transaction(async (tx) => {
        const row = await tx.project.create({
          data: {
            organizationId: m.organizationId,
            name: input.name,
            description: input.description ?? null,
            kind: input.kind,
            createdById: userId,
          },
        });
        await seedProjectDefaults(tx, row);
        return row;
      });
      await this.audit.record({
        action: 'project.created',
        organizationId: m.organizationId,
        actorUserId: userId,
        resourceType: 'project',
        resourceId: project.id,
        metadata: { name: project.name, kind: project.kind },
      });
      return this.one(project);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(NAME_TAKEN);
      throw e;
    }
  }

  /** "Try the demo": the same practice project the setup wizard offers, made any time. */
  async createSample(userId: string) {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'projects.write');
    await this.assertNameFree(m.organizationId, 'Sample project');
    const project = await this.prisma.$transaction((tx) =>
      createSampleProject(tx, this.box, m.organizationId, userId),
    );
    await this.audit.record({
      action: 'project.created',
      organizationId: m.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: project.id,
      metadata: { name: project.name, kind: project.kind, sample: true },
    });
    return this.one(project);
  }

  async update(userId: string, projectId: string, input: z.output<typeof C.UpdateProjectSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'projects.write', true);
    if (input.recordPassedVideo !== undefined) {
      await this.lib.project(userId, projectId, 'projects.video', true);
    }
    if (input.defaultBrowser) await assertBrowser(this.prisma, input.defaultBrowser);
    if (input.defaultBrowser || input.defaultViewport)
      assertPhoneBrowser(
        input.defaultBrowser ?? project.defaultBrowser,
        input.defaultViewport ?? project.defaultViewport,
      );
    if (input.name !== undefined && input.name !== project.name) {
      await this.assertNameFree(project.organizationId, input.name, projectId);
    }
    try {
      const updated = await this.prisma.project.update({
        where: { id: projectId },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.defaultBrowser && { defaultBrowser: input.defaultBrowser }),
          ...(input.defaultViewport && { defaultViewport: input.defaultViewport }),
          ...(input.selfHealing && { selfHealing: input.selfHealing }),
          ...(input.testIdAttribute && { testIdAttribute: input.testIdAttribute }),
          ...(input.storeApiBodies !== undefined && { storeApiBodies: input.storeApiBodies }),
          ...(input.recordPassedVideo !== undefined && {
            recordPassedVideo: input.recordPassedVideo,
          }),
          ...(input.captureScreenshots !== undefined && {
            captureScreenshots: input.captureScreenshots,
          }),
        },
      });
      await this.audit.record({
        action: 'project.updated',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'project',
        resourceId: projectId,
        metadata: { fields: Object.keys(input).join(',') },
      });
      return this.one(updated);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(NAME_TAKEN);
      throw e;
    }
  }

  async setArchived(userId: string, projectId: string, archived: boolean) {
    const { project } = await this.lib.project(userId, projectId, 'projects.archive');
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { archivedAt: archived ? new Date() : null },
    });
    await this.audit.record({
      action: archived ? 'project.archived' : 'project.unarchived',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: { name: project.name },
    });
    return this.one(updated);
  }

  /** Choose the test that signs in. Any saved login made by the old choice is forgotten. */
  async setSignIn(userId: string, projectId: string, input: z.output<typeof C.SetSignInSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'projects.write', true);
    if (input.testId) {
      const test = await this.prisma.testCase.findFirst({
        where: { id: input.testId, projectId, archivedAt: null },
        select: { id: true },
      });
      if (!test)
        throw new UnprocessableEntityException(
          'Choose a test of this project that signs in. Create it first if you have none.',
        );
    }
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { signInTestId: input.testId },
    });
    await this.prisma.savedLogin.deleteMany({ where: { projectId } });
    await this.audit.record({
      action: 'project.sign_in_set',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: { testId: input.testId ?? 'none' },
    });
    return this.one(updated);
  }

  /** The next run that starts signed in signs in again. */
  async forgetLogin(userId: string, projectId: string) {
    const { project } = await this.lib.project(userId, projectId, 'projects.write', true);
    await this.prisma.savedLogin.deleteMany({ where: { projectId } });
    await this.audit.record({
      action: 'project.saved_login_forgotten',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: {},
    });
  }

  /** Delete for good: tests, runs, results, schedules, environments and stored files. Callers confirm first. */
  async remove(userId: string, projectId: string) {
    const { project } = await this.lib.project(userId, projectId, 'projects.delete');
    const files = await this.prisma.artifact.findMany({
      where: { projectId },
      select: { storageKey: true },
    });
    await this.prisma.project.delete({ where: { id: projectId } });
    for (const f of files) await this.storage.remove(f.storageKey).catch(() => undefined);
    await this.audit.record({
      action: 'project.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: { name: project.name },
    });
  }
}
