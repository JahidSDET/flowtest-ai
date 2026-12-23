import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SCHEDULE_QUEUE, type ScheduleJob } from '@flowtest/server-kit';
import type { PrismaClient } from '@flowtest/db';
import type * as C from '@flowtest/contracts';
import type { z } from 'zod';
import { AuditService } from '../common/audit.service.js';
import { QueueService } from '../common/queue.service.js';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { assertBrowser, assertPhoneBrowser, chooseBrowser } from './run-browsers.js';

type Row = Awaited<ReturnType<PrismaClient['schedule']['findUniqueOrThrow']>>;

@Injectable()
export class SchedulesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The next few run times, or a plain-language error when the timing text is not valid. */
  private async preview(cron: string, timezone: string): Promise<string[]> {
    try {
      const boss = await this.queue.boss();
      return boss
        .previewSchedule(cron, { tz: timezone })
        .slice(0, 3)
        .map((d) => d.toISOString());
    } catch {
      throw new UnprocessableEntityException(
        'That timing is not valid. Use five fields like "0 7 * * 1-5" (minute, hour, day, month, weekday) and a time zone such as Europe/London.',
      );
    }
  }

  private async view(r: Row) {
    const [test, suite, tag] = await Promise.all([
      r.testCaseId
        ? this.prisma.testCase.findUnique({ where: { id: r.testCaseId }, select: { name: true } })
        : null,
      r.suiteId
        ? this.prisma.testSuite.findUnique({ where: { id: r.suiteId }, select: { name: true } })
        : null,
      r.tagId
        ? this.prisma.tag.findUnique({ where: { id: r.tagId }, select: { name: true } })
        : null,
    ]);
    return {
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      testId: r.testCaseId,
      suiteId: r.suiteId,
      tagId: r.tagId,
      targetName: test?.name ?? suite?.name ?? (tag ? `Tag: ${tag.name}` : ''),
      environmentId: r.environmentId,
      browser: r.browser,
      viewport: r.viewport,
      cron: r.cron,
      timezone: r.timezone,
      enabled: r.enabled,
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      nextRuns: r.enabled ? await this.preview(r.cron, r.timezone).catch(() => []) : [],
    };
  }

  private async sync(r: Row) {
    const boss = await this.queue.boss();
    if (r.enabled)
      await boss.schedule(SCHEDULE_QUEUE, r.cron, { scheduleId: r.id } satisfies ScheduleJob, {
        key: r.id,
        tz: r.timezone,
      });
    else await boss.unschedule(SCHEDULE_QUEUE, r.id);
  }

  async list(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.schedule.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });
    return { items: await Promise.all(rows.map((r) => this.view(r))) };
  }

  async create(userId: string, projectId: string, input: z.output<typeof C.CreateScheduleSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'runs.start', true);
    if (input.testId) {
      const t = await this.prisma.testCase.findFirst({ where: { id: input.testId, projectId } });
      if (!t) throw new UnprocessableEntityException('That test was not found in this project.');
    }
    if (input.suiteId) {
      const s = await this.prisma.testSuite.findFirst({ where: { id: input.suiteId, projectId } });
      if (!s) throw new UnprocessableEntityException('That suite was not found in this project.');
    }
    if (input.tagId) {
      const g = await this.prisma.tag.findFirst({ where: { id: input.tagId, projectId } });
      if (!g) throw new UnprocessableEntityException('That tag was not found in this project.');
    }
    if (input.environmentId) {
      const e = await this.prisma.environment.findFirst({
        where: { id: input.environmentId, projectId },
      });
      if (!e)
        throw new UnprocessableEntityException('That environment was not found in this project.');
    }
    await this.preview(input.cron, input.timezone);
    if (input.browser) await assertBrowser(this.prisma, input.browser);
    const device = await chooseBrowser(this.prisma, input, project);
    const row = await this.prisma.schedule.create({
      data: {
        projectId,
        name: input.name,
        testCaseId: input.testId ?? null,
        suiteId: input.suiteId ?? null,
        tagId: input.tagId ?? null,
        environmentId: input.environmentId ?? null,
        ...device,
        cron: input.cron,
        timezone: input.timezone,
        enabled: input.enabled,
        createdById: userId,
      },
    });
    await this.sync(row);
    await this.audit.record({
      action: 'schedule.created',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'schedule',
      resourceId: row.id,
    });
    return this.view(row);
  }

  private async find(userId: string, id: string) {
    const row = await this.prisma.schedule.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('That schedule was not found.');
    const { project } = await this.lib.project(userId, row.projectId, 'runs.start', true);
    return { row, project };
  }

  async update(userId: string, id: string, input: z.output<typeof C.UpdateScheduleSchema>) {
    const { row, project } = await this.find(userId, id);
    await this.preview(input.cron ?? row.cron, input.timezone ?? row.timezone);
    if (input.browser) await assertBrowser(this.prisma, input.browser);
    if (input.browser || input.viewport)
      assertPhoneBrowser(input.browser ?? row.browser, input.viewport ?? row.viewport);
    const updated = await this.prisma.schedule.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.environmentId !== undefined && { environmentId: input.environmentId }),
        ...(input.browser && { browser: input.browser }),
        ...(input.viewport && { viewport: input.viewport }),
        ...(input.cron && { cron: input.cron }),
        ...(input.timezone && { timezone: input.timezone }),
        ...(input.enabled !== undefined && { enabled: input.enabled }),
      },
    });
    await this.sync(updated);
    await this.audit.record({
      action: 'schedule.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'schedule',
      resourceId: id,
    });
    return this.view(updated);
  }

  async remove(userId: string, id: string) {
    const { project } = await this.find(userId, id);
    await (await this.queue.boss()).unschedule(SCHEDULE_QUEUE, id);
    await this.prisma.schedule.delete({ where: { id } });
    await this.audit.record({
      action: 'schedule.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'schedule',
      resourceId: id,
    });
  }
}
