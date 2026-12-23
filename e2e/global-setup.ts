import { rm } from 'node:fs/promises';
import { createPrisma } from '@flowtest/db';
import { OWNER_STATE } from './support/session.js';

/** Every run starts from a fresh install: the setup wizard has not run yet. */
export default async function globalSetup() {
  await rm(OWNER_STATE, { force: true });
  const prisma = createPrisma();
  try {
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings" CASCADE',
    );
  } finally {
    await prisma.$disconnect();
  }
}
