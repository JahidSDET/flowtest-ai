import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { AUTH, PRISMA, SECRET_BOX } from '../common/tokens.js';
import type { SecretBox } from '@flowtest/server-kit';
import { createSampleProject } from './sample-project.js';
import { AuditService } from '../common/audit.service.js';
import type { Auth } from '../auth/auth.factory.js';
import type { AuthUser } from '../auth/session.guard.js';
import { AccessService } from './access.service.js';

const accentOf = (settings: unknown): string | null => {
  const v = (settings as { accentColor?: unknown } | null)?.accentColor;
  return typeof v === 'string' ? v : null;
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'org';

@Injectable()
export class AccountsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
  ) {}

  async setupStatus() {
    const s = await this.prisma.installSettings.findUnique({ where: { id: 'install' } });
    return { setupComplete: Boolean(s?.setupCompletedAt) };
  }

  /** Runs once. The conditional update makes two simultaneous requests safe: only one can win. */
  async runSetup(input: z.output<typeof C.SetupRequestSchema>) {
    // INSERT ... ON CONFLICT DO NOTHING: two simultaneous first requests must not trip over each other.
    await this.prisma.installSettings.createMany({
      data: [{ id: 'install' }],
      skipDuplicates: true,
    });
    const ctx = await this.auth.$context;
    const passwordHash = await ctx.password.hash(input.adminPassword);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.installSettings.updateMany({
        where: { id: 'install', setupCompletedAt: null },
        data: { setupCompletedAt: new Date(), instanceName: input.organizationName },
      });
      if (claimed.count === 0) {
        throw new ConflictException(
          'Setup is already finished. Sign in with the admin account instead.',
        );
      }
      const userId = randomUUID();
      await tx.user.create({
        data: {
          id: userId,
          name: input.adminName,
          email: input.adminEmail,
          emailVerified: true,
          accounts: {
            create: {
              id: randomUUID(),
              accountId: userId,
              providerId: 'credential',
              password: passwordHash,
            },
          },
        },
      });
      const org = await tx.organization.create({
        data: {
          name: input.organizationName,
          slug: `${slugify(input.organizationName)}-${randomUUID().slice(0, 6)}`,
          members: { create: { userId, role: 'OWNER' } },
        },
      });
      if (input.createSampleProject) {
        await createSampleProject(tx, this.box, org.id, userId);
      }
      await this.audit.record(
        {
          action: 'setup.completed',
          organizationId: org.id,
          actorUserId: userId,
          resourceType: 'organization',
          resourceId: org.id,
        },
        tx,
      );
      return { organizationId: org.id };
    });
  }

  async me(user: AuthUser) {
    const m = await this.prisma.member.findFirst({
      where: { userId: user.id },
      include: { organization: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      user: { id: user.id, name: user.name, email: user.email },
      organization: m
        ? {
            id: m.organization.id,
            name: m.organization.name,
            slug: m.organization.slug,
            logo: m.organization.logo,
            accentColor: accentOf(m.organization.settings),
          }
        : null,
      role: m?.role ?? null,
    };
  }

  async updateMe(user: AuthUser, name: string) {
    await this.prisma.user.update({ where: { id: user.id }, data: { name } });
    return this.me({ ...user, name });
  }

  async updateOrganization(
    userId: string,
    orgId: string,
    input: z.output<typeof C.UpdateOrganizationSchema>,
  ) {
    await this.access.requireRole(userId, orgId, 'org.settings');
    const current = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const settings = { ...((current.settings as object | null) ?? {}) } as Record<string, unknown>;
    if (input.accentColor !== undefined) {
      if (input.accentColor === null) delete settings.accentColor;
      else settings.accentColor = input.accentColor;
    }
    const org = await this.prisma.organization.update({
      where: { id: orgId },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.logo !== undefined && { logo: input.logo }),
        ...(input.accentColor !== undefined && { settings: settings as object }),
      },
    });
    await this.audit.record({
      action: 'organization.updated',
      organizationId: orgId,
      actorUserId: userId,
      resourceType: 'organization',
      resourceId: orgId,
      metadata: { fields: Object.keys(input).join(',') },
    });
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      logo: org.logo,
      accentColor: accentOf(org.settings),
    };
  }

  async listAudit(
    userId: string,
    orgId: string,
    q: {
      action?: string;
      actorUserId?: string;
      from?: string;
      to?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    await this.access.requireRole(userId, orgId, 'audit.view');
    const limit = q.limit ?? 50;
    const created: { gte?: Date; lte?: Date } = {};
    if (q.from) created.gte = new Date(q.from);
    if (q.to) created.lte = new Date(q.to);
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        organizationId: orgId,
        ...(q.action && { action: q.action }),
        ...(q.actorUserId && { actorUserId: q.actorUserId }),
        ...((created.gte || created.lte) && { createdAt: created }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    });
    const page = rows.slice(0, limit);
    const actorIds = [...new Set(page.map((r) => r.actorUserId).filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      items: page.map((r) => ({
        id: r.id,
        action: r.action,
        actorUserId: r.actorUserId,
        actorName: r.actorUserId ? (names.get(r.actorUserId) ?? null) : null,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        metadata: r.metadata as Record<string, unknown>,
        createdAt: r.createdAt.toISOString(),
      })),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }
}
