/**
 * Moves every secret to a new encryption key.
 *
 *   node dist/cli/rotate-key.js            re-encrypt everything with ENCRYPTION_KEY
 *   node dist/cli/rotate-key.js --dry-run  only count what would change
 *
 * deploy/install/rotate-key.sh runs this for you, with a backup first.
 */
import { createPrisma } from '@flowtest/db';
import { SecretBox } from '@flowtest/server-kit';
import { loadEnv } from '../config.js';
import { rotateKeys } from './rotate.js';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const env = loadEnv();
  if (!env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not set.');
  if (!dryRun && env.ENCRYPTION_KEY_VERSION > 1 && !env.ENCRYPTION_KEY_PREVIOUS) {
    console.warn(
      'ENCRYPTION_KEY_PREVIOUS is not set. Values written with the old key cannot be read, so the run will stop if there are any.',
    );
  }
  const box = SecretBox.fromEnv(env);
  const prisma = createPrisma(env.DATABASE_URL);
  try {
    const r = await rotateKeys(prisma, box, dryRun);
    if (r.unreadable.length > 0) {
      console.error(
        `Nothing was changed. ${r.unreadable.length} secret(s) cannot be read with the keys in .env:\n  ${r.unreadable.join('\n  ')}\nSet ENCRYPTION_KEY_PREVIOUS to the key they were written with, or enter those secrets again in the app.`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(
      `${dryRun ? 'Would move' : 'Moved'} ${r.rotated} secret(s) to key version ${box.currentVersion}. ${r.current} were already on it.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
