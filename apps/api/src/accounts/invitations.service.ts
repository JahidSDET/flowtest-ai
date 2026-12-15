import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canInviteRole, type Role } from '@flowtest/contracts';
import type { Invitation, PrismaClient } from '@flowtest/db';
import { AUTH, ENV, PRISMA } from '../common/tokens.js';
import { AuditService } from '../common/audit.service.js';
import type { Auth } from '../auth/auth.factory.js';
import type { Env } from '../config.js';
import { AccessService } from './access.service.js';

const DAY = 24 * 60 * 60 * 1000;
export const INVITE_TTL_MS = 7 * DAY;
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const status = (i: Invitation) =>
  i.status === 'PENDING' && i.expiresAt.getTime() <= Date.now() ? ('EXPIRED' as const) : i.status;
const dto = (i: Invitation) => ({
  id: i.id,
  email: i.email,
  role: i.role,
  status: status(i),
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(),
});

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(ENV) private readonly env: Env,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  private link(token: string) {
    return `${this.env.APP_URL.replace(/\/$/, '')}/accept-invite?token=${token}`;
  }
  private newToken() {
    const token = randomBytes(32).toString('base64url');
    return { token, tokenHash: hashToken(token) };
  }

  async list(userId: string, orgId: string) {
    await this.access.requireRole(userId, orgId, 'members.manage');
    const rows = await this.prisma.invitation.findMany({
      where: { organizationId: orgId, status: { not: 'ACCEPTED' } },
      orderBy: { createdAt: 'desc' },
    });
    return { items: rows.map(dto) };
  }

  async create(userId: string, orgId: string, input: { email: string; role: Role }) {
    const actor = await this.access.requireRole(userId, orgId, 'members.manage');
    if (!canInviteRole(actor.role, input.role))
      throw new ForbiddenException('Only an Owner can invite another Owner.');
    if (await this.prisma.user.findUnique({ where: { email: input.email } })) {
      throw new ConflictException(
        'Someone with this email already has an account. Ask them to sign in instead.',
      );
    }
    const pending = await this.prisma.invitation.findFirst({
      where: {
        organizationId: orgId,
        email: input.email,
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
    });
    if (pending)
      throw new ConflictException(
        'This email already has a pending invitation. Resend it or revoke it first.',
      );
    const { token, tokenHash } = this.newToken();
    const inv = await this.prisma.invitation.create({
      data: {
        organizationId: orgId,
        email: input.email,
        role: input.role,
        tokenHash,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        invitedById: userId,
      },
    });
    await this.audit.record({
      action: 'invitation.created',
      organizationId: orgId,
      actorUserId: userId,
      resourceType: 'invitation',
      resourceId: inv.id,
      metadata: { email: inv.email, role: inv.role },
    });
    return { invitation: dto(inv), link: this.link(token) };
  }

  private async load(invitationId: string, userId: string) {
    const inv = await this.prisma.invitation.findUnique({ where: { id: invitationId } });
    if (!inv) throw new NotFoundException('That invitation was not found.');
    const actor = await this.access.requireRole(userId, inv.organizationId, 'members.manage');
    return { inv, actor };
  }

  async revoke(userId: string, invitationId: string) {
    const { inv } = await this.load(invitationId, userId);
    if (inv.status !== 'PENDING')
      throw new ConflictException('Only pending invitations can be revoked.');
    await this.prisma.invitation.update({ where: { id: inv.id }, data: { status: 'REVOKED' } });
    await this.audit.record({
      action: 'invitation.revoked',
      organizationId: inv.organizationId,
      actorUserId: userId,
      resourceType: 'invitation',
      resourceId: inv.id,
      metadata: { email: inv.email },
    });
  }

  /** A new link replaces the old one, and the 7 days start again. */
  async resend(userId: string, invitationId: string) {
    const { inv, actor } = await this.load(invitationId, userId);
    if (inv.status === 'ACCEPTED')
      throw new ConflictException('This invitation was already accepted.');
    if (!canInviteRole(actor.role, inv.role))
      throw new ForbiddenException('Only an Owner can invite another Owner.');
    const { token, tokenHash } = this.newToken();
    const updated = await this.prisma.invitation.update({
      where: { id: inv.id },
      data: { tokenHash, status: 'PENDING', expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
    });
    await this.audit.record({
      action: 'invitation.resent',
      organizationId: inv.organizationId,
      actorUserId: userId,
      resourceType: 'invitation',
      resourceId: inv.id,
      metadata: { email: inv.email },
    });
    return { invitation: dto(updated), link: this.link(token) };
  }

  private async usable(token: string) {
    const inv = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { organization: true },
    });
    if (!inv || inv.status !== 'PENDING') {
      throw new NotFoundException(
        'This invitation link is not valid any more. Ask your admin to send a new one.',
      );
    }
    if (inv.expiresAt.getTime() <= Date.now()) {
      throw new NotFoundException('This invitation link has expired. Ask your admin to resend it.');
    }
    return inv;
  }

  async lookup(token: string) {
    const inv = await this.usable(token);
    return { organizationName: inv.organization.name, email: inv.email, role: inv.role };
  }

  async accept(input: { token: string; name: string; password: string }) {
    const inv = await this.usable(input.token);
    if (await this.prisma.user.findUnique({ where: { email: inv.email } })) {
      throw new ConflictException('An account with this email already exists. Sign in instead.');
    }
    const hash = await (await this.auth.$context).password.hash(input.password);
    await this.prisma.$transaction(async (tx) => {
      // Single use: only one request can flip PENDING to ACCEPTED.
      const claimed = await tx.invitation.updateMany({
        where: { id: inv.id, status: 'PENDING' },
        data: { status: 'ACCEPTED' },
      });
      if (claimed.count === 0)
        throw new NotFoundException('This invitation link was already used.');
      const userId = randomUUID();
      await tx.user.create({
        data: {
          id: userId,
          name: input.name,
          email: inv.email,
          emailVerified: true,
          accounts: {
            create: {
              id: randomUUID(),
              accountId: userId,
              providerId: 'credential',
              password: hash,
            },
          },
          memberships: { create: { organizationId: inv.organizationId, role: inv.role } },
        },
      });
      await this.audit.record(
        {
          action: 'invitation.accepted',
          organizationId: inv.organizationId,
          actorUserId: userId,
          resourceType: 'invitation',
          resourceId: inv.id,
          metadata: { email: inv.email, role: inv.role },
        },
        tx,
      );
    });
  }
}
