import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { can, type Action, type Role } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { PRISMA } from '../common/tokens.js';

const ACTION_HELP: Partial<Record<Action, string>> = {
  'members.manage':
    'Managing members needs the Admin or Owner role. Ask an Owner or Admin to change your role.',
  'audit.view': 'The audit log is visible to Admins and Owners.',
  'org.settings': 'Changing organization settings needs the Admin or Owner role.',
  'install.manage': 'Only an Owner can do this.',
};

export type Membership = { memberId: string; organizationId: string; userId: string; role: Role };

/** The one place that answers "is this user allowed to do this in this organization?" */
@Injectable()
export class AccessService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Not a member of the organization looks the same as the organization not existing. */
  async requireMember(userId: string, organizationId: string): Promise<Membership> {
    const m = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    });
    if (!m) throw new NotFoundException('That organization was not found.');
    return { memberId: m.id, organizationId, userId, role: m.role };
  }

  async requireRole(userId: string, organizationId: string, action: Action): Promise<Membership> {
    const m = await this.requireMember(userId, organizationId);
    this.assertCan(m.role, action);
    return m;
  }

  assertCan(role: Role, action: Action): void {
    if (!can(role, action)) {
      throw new ForbiddenException(
        ACTION_HELP[action] ??
          'Your role does not allow this. Ask an Admin or Owner if you need access.',
      );
    }
  }
}
