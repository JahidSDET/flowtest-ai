import { createPrisma } from './index.js';

/** Repeatable: running it twice leaves the same data. */
async function main() {
  const prisma = createPrisma();
  try {
    await prisma.installSettings.upsert({
      where: { id: 'install' },
      update: {},
      create: { id: 'install', instanceName: 'FlowTest' },
    });
    console.log('Seed complete');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
