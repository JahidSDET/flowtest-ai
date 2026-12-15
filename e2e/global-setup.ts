import { createPrisma } from '@flowtest/db';

/** Every run starts from a fresh install: the setup wizard has not run yet. */
export default async function globalSetup() {
  const prisma = createPrisma();
  try {
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings" CASCADE',
    );
  } finally {
    await prisma.$disconnect();
  }
}
