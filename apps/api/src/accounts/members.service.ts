import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canChangeMemberRole, canRemoveMember, type Role } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { AUTH, PRISMA } from '../common/tokens.js';
import { AuditService } from '../common/audit.service.js';
import { resetLinks, type Auth } from '../auth/auth.factory.js';
import { AccessService } from './access.service.js';

const toDto = (m: {
  id: string;
  userId: string;
  role: Role;
  createdAt: Date;
  user: { name: string; email: string };
}) => ({
  id: m.id,
  userId: m.userId,
  name: m.user.name,
  email: m.user.email,
  role: m.role,
  createdAt: m.createdAt.toISOString(),
});

@Injectable()
export class MembersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  async list(userId: string, orgId: string) {
    await this.access.requireMember(userId, orgId); // every role may see who is on the team
    const rows = await this.prisma.member.findMany({
      where: { organizationId: orgId },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });
    return { items: rows.map(toDto) };
  }

  private async target(memberId: string) {
    const m = await this.prisma.member.findUnique({
      where: { id: memberId },
      include: { user: true },
    });
    if (!m) throw new NotFoundException('That member was not found.');
    return m;
  }

  async changeRole(userId: string, memberId: string, role: Role) {
    const target = await this.target(memberId);
    const actor = await this.access.requireRole(userId, target.organizationId, 'members.manage');
    if (!canChangeMemberRole(actor.role, target.role, role)) {
      throw new ForbiddenException('Only an Owner can change an Owner or make someone an Owner.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      // Lock the organization's owners so two demotions can't both succeed.
      await tx.$queryRaw`SELECT id FROM "Member" WHERE "organizationId" = ${target.organizationId} AND role = 'OWNER' FOR UPDATE`;
      if (target.role === 'OWNER' && role !== 'OWNER') {
        const owners = await tx.member.count({
          where: { organizationId: target.organizationId, role: 'OWNER' },
        });
        if (owners <= 1)
          throw new ConflictException(
            'An organization needs at least one Owner. Make someone else an Owner first.',
          );
      }
      const m = await tx.member.update({
        where: { id: memberId },
        data: { role },
        include: { user: true },
      });
      await this.audit.record(
        {
          action: 'member.role_changed',
          organizationId: m.organizationId,
          actorUserId: userId,
          resourceType: 'member',
          resourceId: memberId,
          metadata: { from: target.role, to: role, email: m.user.email },
        },
        tx,
      );
      return m;
    });
    return toDto(updated);
  }

  async remove(userId: string, memberId: string) {
    const target = await this.target(memberId);
    const actor = await this.access.requireRole(userId, target.organizationId, 'members.manage');
    if (!canRemoveMember(actor.role, target.role))
      throw new ForbiddenException('Only an Owner can remove an Owner.');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Member" WHERE "organizationId" = ${target.organizationId} AND role = 'OWNER' FOR UPDATE`;
      if (target.role === 'OWNER') {
        const owners = await tx.member.count({
          where: { organizationId: target.organizationId, role: 'OWNER' },
        });
        if (owners <= 1)
          throw new ConflictException(
            'The last Owner cannot be removed. Make someone else an Owner first.',
          );
      }
      await tx.member.delete({ where: { id: memberId } });
      await tx.session.deleteMany({ where: { userId: target.userId } }); // revoke access immediately
      await this.audit.record(
        {
          action: 'member.removed',
          organizationId: target.organizationId,
          actorUserId: userId,
          resourceType: 'member',
          resourceId: memberId,
          metadata: { email: target.user.email, role: target.role },
        },
        tx,
      );
    });
  }

  async transferOwnership(userId: string, orgId: string, memberId: string) {
    const actor = await this.access.requireMember(userId, orgId);
    this.access.assertCan(actor.role, 'install.manage');
    const target = await this.target(memberId);
    if (target.organizationId !== orgId) throw new NotFoundException('That member was not found.');
    if (target.userId === userId)
      throw new BadRequestException('Choose another member to become the Owner.');
    await this.prisma.$transaction(async (tx) => {
      await tx.member.update({ where: { id: memberId }, data: { role: 'OWNER' } });
      await tx.member.update({ where: { id: actor.memberId }, data: { role: 'ADMIN' } });
      await this.audit.record(
        {
          action: 'ownership.transferred',
          organizationId: orgId,
          actorUserId: userId,
          resourceType: 'member',
          resourceId: memberId,
          metadata: { to: target.user.email },
        },
        tx,
      );
    });
  }

  /** One-time link an admin copies and sends to someone who forgot their password (works without email). */
  async createResetLink(userId: string, memberId: string) {
    const target = await this.target(memberId);
    const actor = await this.access.requireRole(userId, target.organizationId, 'members.manage');
    if (target.role === 'OWNER' && actor.role !== 'OWNER')
      throw new ForbiddenException('Only an Owner can reset an Owner password.');
    const email = target.user.email.toLowerCase();
    resetLinks.delete(email);
    const appUrl = new URL(this.auth.options.baseURL ?? 'http://localhost');
    await this.auth.api.requestPasswordReset({
      body: { email, redirectTo: `${appUrl.origin}/reset-password` },
    });
    const link = resetLinks.get(email);
    resetLinks.delete(email);
    if (!link) throw new ConflictException('Could not create a reset link. Try again.');
    return { link };
  }
}
