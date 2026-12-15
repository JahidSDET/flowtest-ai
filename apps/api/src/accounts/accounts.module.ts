import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { createPrisma } from '@flowtest/db';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { AuditService } from '../common/audit.service.js';
import { AUTH, ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import { SecretBox } from '../common/secret-box.js';
import { createAuth, type Auth } from '../auth/auth.factory.js';
import { SessionGuard } from '../auth/session.guard.js';
import { loadEnv } from '../config.js';
import { AccessService } from './access.service.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';
import { InvitationsService } from './invitations.service.js';
import { MembersService } from './members.service.js';

@Module({
  controllers: [AccountsController],
  providers: [
    { provide: ENV, useFactory: () => loadEnv() },
    {
      provide: PRISMA,
      inject: [ENV],
      useFactory: (env: ReturnType<typeof loadEnv>) => createPrisma(env.DATABASE_URL),
    },
    {
      provide: AUTH,
      inject: [ENV, PRISMA, AuditService],
      useFactory: (
        env: ReturnType<typeof loadEnv>,
        prisma: ReturnType<typeof createPrisma>,
        audit: AuditService,
      ): Auth => {
        const record = async (userId: string, action: 'auth.sign_in' | 'auth.password_reset') => {
          const m = await prisma.member.findFirst({ where: { userId } });
          if (m)
            await audit.record({ action, organizationId: m.organizationId, actorUserId: userId });
        };
        return createAuth(prisma, env, {
          onSignIn: (id) => record(id, 'auth.sign_in'),
          onPasswordReset: (id) => record(id, 'auth.password_reset'),
        });
      },
    },
    {
      provide: SECRET_BOX,
      inject: [ENV],
      useFactory: (env: ReturnType<typeof loadEnv>) => SecretBox.fromEnv(env),
    },
    AuditService,
    RateLimitGuard,
    AccessService,
    AccountsService,
    MembersService,
    InvitationsService,
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [PRISMA, AUTH, ENV, SECRET_BOX, AuditService, AccessService],
})
export class AccountsModule {}
