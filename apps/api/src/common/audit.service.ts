import { Inject, Injectable } from '@nestjs/common';
import type { AuditAction } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { PRISMA } from './tokens.js';

type Db = Pick<PrismaClient, 'auditEvent'>;

@Injectable()
export class AuditService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Never pass secrets, tokens or passwords in metadata. Pass `tx` to record inside a transaction. */
  async record(
    e: {
      action: AuditAction;
      organizationId?: string | null;
      actorUserId?: string | null;
      resourceType?: string;
      resourceId?: string;
      metadata?: Record<string, string | number | boolean | null>;
    },
    tx: Db = this.prisma,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        action: e.action,
        organizationId: e.organizationId ?? null,
        actorUserId: e.actorUserId ?? null,
        resourceType: e.resourceType ?? null,
        resourceId: e.resourceId ?? null,
        metadata: e.metadata ?? {},
      },
    });
  }
}
