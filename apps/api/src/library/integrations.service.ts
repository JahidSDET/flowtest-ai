import { createHash, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  emailAvailable,
  maskWebhookUrl,
  send,
  type Channel,
  type RunNotice,
  type SecretBox,
} from '@flowtest/server-kit';
import type { PrismaClient } from '@flowtest/db';
import type * as C from '@flowtest/contracts';
import type { z } from 'zod';
import { AccessService } from '../accounts/access.service.js';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';

type ChannelRow = Awaited<ReturnType<PrismaClient['notificationChannel']['findUniqueOrThrow']>>;
const NO_ORG = 'That organization was not found.';

@Injectable()
export class IntegrationsService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Older channels kept the web address in plain text. Lock them up once; later starts find nothing to do. */
  async onModuleInit() {
    try {
      const rows = await this.prisma.notificationChannel.findMany({
        where: { kind: 'WEBHOOK', targetSecret: null },
      });
      for (const r of rows)
        await this.prisma.notificationChannel.update({
          where: { id: r.id },
          data: { ...this.targetFields('WEBHOOK', r.target) },
        });
    } catch (e) {
      new Logger('IntegrationsService').warn(
        `Could not lock up notification addresses: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  /** Web addresses are stored encrypted and shown masked; email addresses are plain. */
  private targetFields(kind: string, target: string) {
    return kind === 'WEBHOOK'
      ? { target: maskWebhookUrl(target), targetSecret: this.secrets.encrypt(target) }
      : { target, targetSecret: null };
  }

  private realTarget(row: ChannelRow) {
    return row.targetSecret ? this.secrets.decrypt(row.targetSecret) : row.target;
  }

  // ---- API tokens ----
  private tokenView(
    t: Awaited<ReturnType<PrismaClient['apiToken']['findUniqueOrThrow']>>,
    names: Map<string, string>,
  ) {
    return {
      id: t.id,
      name: t.name,
      prefix: t.prefix,
      createdByName: names.get(t.createdById) ?? null,
      createdAt: t.createdAt.toISOString(),
      lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
      lastClient: t.lastClient,
      revoked: t.revokedAt !== null,
      scopes: t.scopes as C.TokenScope[],
      projectIds: t.projectIds,
    };
  }

  async listTokens(userId: string, orgId: string, includeRevoked = false) {
    await this.access.requireRoleFor(userId, orgId, 'org.settings', NO_ORG);
    const rows = await this.prisma.apiToken.findMany({
      // Access tokens of connected apps are listed under Connected apps, not here.
      where: {
        organizationId: orgId,
        oauthGrantId: null,
        // Revoked and expired tokens are hidden unless asked for, so the list stays short.
        ...(!includeRevoked && {
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        }),
      },
      orderBy: { createdAt: 'desc' },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.createdById) } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return { items: rows.map((r) => this.tokenView(r, names)) };
  }

  async createToken(userId: string, orgId: string, input: z.output<typeof C.CreateApiTokenSchema>) {
    await this.access.requireRoleFor(userId, orgId, 'org.settings', NO_ORG);
    if (input.projectIds.length > 0) {
      const found = await this.prisma.project.count({
        where: { id: { in: input.projectIds }, organizationId: orgId },
      });
      if (found !== new Set(input.projectIds).size)
        throw new UnprocessableEntityException('One of the chosen projects was not found.');
    }
    const token = `ft_${randomBytes(24).toString('base64url')}`;
    const row = await this.prisma.apiToken.create({
      data: {
        organizationId: orgId,
        name: input.name,
        prefix: token.slice(0, 9),
        tokenHash: createHash('sha256').update(token).digest('hex'),
        createdById: userId,
        scopes: [...new Set(input.scopes)],
        projectIds: [...new Set(input.projectIds)],
      },
    });
    await this.audit.record({
      action: 'api_token.created',
      organizationId: orgId,
      actorUserId: userId,
      resourceType: 'api_token',
      resourceId: row.id,
      metadata: { scopes: row.scopes.join(','), projects: row.projectIds.length },
    });
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    return { ...this.tokenView(row, new Map([[userId, me?.name ?? '']])), token };
  }

  async revokeToken(userId: string, tokenId: string) {
    const row = await this.prisma.apiToken.findUnique({ where: { id: tokenId } });
    if (!row || row.oauthGrantId) throw new NotFoundException('That API token was not found.');
    await this.access.requireRoleFor(userId, row.organizationId, 'org.settings', NO_ORG);
    await this.prisma.apiToken.update({ where: { id: tokenId }, data: { revokedAt: new Date() } });
    await this.audit.record({
      action: 'api_token.revoked',
      organizationId: row.organizationId,
      actorUserId: userId,
      resourceType: 'api_token',
      resourceId: tokenId,
    });
  }

  // ---- notification channels ----
  private channelView(c: ChannelRow) {
    return {
      id: c.id,
      projectId: c.projectId,
      name: c.name,
      kind: c.kind as 'WEBHOOK' | 'EMAIL',
      format: c.format as 'JSON' | 'SLACK',
      target: c.target,
      hasSecret: c.secret !== null,
      onlyFailures: c.onlyFailures,
      onRecovered: c.onRecovered,
      remindAfterMinutes: c.remindAfterMinutes,
      suiteIds: c.scopeSuiteIds,
      testIds: c.scopeTestIds,
      enabled: c.enabled,
      lastStatus: c.lastStatus,
      lastAttemptAt: c.lastAttemptAt?.toISOString() ?? null,
    };
  }

  private checkTarget(kind: string, target: string, format: string) {
    if (kind === 'WEBHOOK') {
      try {
        const u = new URL(target);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
        if (format === 'SLACK' && u.hostname.endsWith('slack.com') && u.protocol !== 'https:')
          throw new Error('slack');
      } catch {
        throw new UnprocessableEntityException(
          'Enter a full web address that starts with http:// or https://.',
        );
      }
    } else {
      const addrs = target.split(',').map((a) => a.trim());
      if (addrs.length === 0 || addrs.some((a) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)))
        throw new UnprocessableEntityException(
          'Enter one or more email addresses separated by commas.',
        );
    }
  }

  /** Keeps only suites and tests that belong to the project, so a channel can never watch someone else's. */
  private async scope(projectId: string, suiteIds: string[], testIds: string[]) {
    const [suites, tests] = await Promise.all([
      suiteIds.length
        ? this.prisma.testSuite.findMany({
            where: { projectId, id: { in: suiteIds } },
            select: { id: true },
          })
        : [],
      testIds.length
        ? this.prisma.testCase.findMany({
            where: { projectId, id: { in: testIds } },
            select: { id: true },
          })
        : [],
    ]);
    return {
      scopeSuiteIds: suites.map((s) => s.id),
      scopeTestIds: tests.map((x) => x.id),
    };
  }

  async listChannels(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.notificationChannel.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });
    return {
      items: rows.map((r) => this.channelView(r)),
      emailAvailable: emailAvailable(this.env),
    };
  }

  async createChannel(
    userId: string,
    projectId: string,
    input: z.output<typeof C.CreateNotificationChannelSchema>,
  ) {
    const { project } = await this.lib.project(userId, projectId, 'environments.manage', true);
    this.checkTarget(input.kind, input.target, input.format);
    const row = await this.prisma.notificationChannel.create({
      data: {
        projectId,
        name: input.name,
        kind: input.kind,
        format: input.kind === 'WEBHOOK' ? input.format : 'JSON',
        ...this.targetFields(input.kind, input.target),
        secret:
          input.kind === 'WEBHOOK' && input.secret ? this.secrets.encrypt(input.secret) : null,
        onlyFailures: input.onlyFailures,
        onRecovered: input.onRecovered,
        remindAfterMinutes: input.remindAfterMinutes,
        ...(await this.scope(projectId, input.suiteIds, input.testIds)),
        enabled: input.enabled,
      },
    });
    await this.audit.record({
      action: 'notification_channel.created',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'notification_channel',
      resourceId: row.id,
    });
    return this.channelView(row);
  }

  private async findChannel(userId: string, id: string) {
    const row = await this.prisma.notificationChannel.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('That channel was not found.');
    const { project } = await this.lib.project(userId, row.projectId, 'environments.manage', true);
    return { row, project };
  }

  async updateChannel(
    userId: string,
    id: string,
    input: z.output<typeof C.UpdateNotificationChannelSchema>,
  ) {
    const { row, project } = await this.findChannel(userId, id);
    if (input.target !== undefined)
      this.checkTarget(row.kind, input.target, input.format ?? row.format);
    const updated = await this.prisma.notificationChannel.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.format && row.kind === 'WEBHOOK' && { format: input.format }),
        ...(input.target !== undefined && this.targetFields(row.kind, input.target)),
        ...(input.secret !== undefined && {
          secret: input.secret ? this.secrets.encrypt(input.secret) : null,
        }),
        ...(input.onlyFailures !== undefined && { onlyFailures: input.onlyFailures }),
        ...(input.onRecovered !== undefined && { onRecovered: input.onRecovered }),
        ...((input.suiteIds !== undefined || input.testIds !== undefined) &&
          (await this.scope(
            row.projectId,
            input.suiteIds ?? row.scopeSuiteIds,
            input.testIds ?? row.scopeTestIds,
          ))),
        ...(input.remindAfterMinutes !== undefined && {
          remindAfterMinutes: input.remindAfterMinutes,
        }),
        ...(input.enabled !== undefined && { enabled: input.enabled }),
      },
    });
    await this.audit.record({
      action: 'notification_channel.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'notification_channel',
      resourceId: id,
    });
    return this.channelView(updated);
  }

  async deleteChannel(userId: string, id: string) {
    const { project } = await this.findChannel(userId, id);
    await this.prisma.notificationChannel.delete({ where: { id } });
    await this.audit.record({
      action: 'notification_channel.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'notification_channel',
      resourceId: id,
    });
  }

  async testChannel(userId: string, id: string) {
    const { row, project } = await this.findChannel(userId, id);
    const notice: RunNotice = {
      kind: 'run',
      status: 'FAILED',
      name: 'Sample test',
      projectName: project.name,
      environmentName: null,
      url: `${this.env.APP_URL.replace(/\/$/, '')}/projects/${project.id}/runs`,
      durationSeconds: 12.3,
      detail: 'This is a sample message from FlowTest Genius to check that the channel works.',
    };
    const channel: Channel = {
      kind: row.kind as Channel['kind'],
      format: row.format as Channel['format'],
      target: this.realTarget(row),
      secret: row.secret ? this.secrets.decrypt(row.secret) : null,
    };
    const result = await send(channel, notice, process.env, {
      blockPrivate: this.env.BLOCK_PRIVATE_TARGETS,
      allowHosts: this.env.TARGET_ALLOW_HOSTS,
    });
    await this.prisma.notificationChannel.update({
      where: { id },
      data: {
        lastStatus: result.ok ? 'OK' : result.message.slice(0, 300),
        lastAttemptAt: new Date(),
      },
    });
    return result;
  }
}
