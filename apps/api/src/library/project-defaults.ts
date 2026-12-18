import type { Prisma } from '@flowtest/db';

/** Ready-made tags every project starts with. People can add their own; nothing is tagged automatically. */
export const DEFAULT_TAGS = [
  { name: 'Smoke', color: '#d97706' },
  { name: 'Regression', color: '#2563eb' },
] as const;

/**
 * What every project starts with: the Smoke and Regression tags to pick from, and one data table named
 * after the project. Safe to call twice: anything that already exists is left alone.
 */
export async function seedProjectDefaults(
  tx: Prisma.TransactionClient,
  project: { id: string; name: string },
) {
  await tx.tag.createMany({
    data: DEFAULT_TAGS.map((tag) => ({ projectId: project.id, ...tag })),
    skipDuplicates: true,
  });
  await tx.dataTable.createMany({
    data: [{ projectId: project.id, name: project.name.slice(0, 120), columns: ['key'], rows: [] }],
    skipDuplicates: true,
  });
}
