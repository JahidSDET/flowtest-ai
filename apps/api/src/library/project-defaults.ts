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
  // A tag exists once per project whatever its capitalization, so "smoke" already there means no "Smoke".
  const have = new Set(
    (await tx.tag.findMany({ where: { projectId: project.id }, select: { name: true } })).map((t) =>
      t.name.toLowerCase(),
    ),
  );
  await tx.tag.createMany({
    data: DEFAULT_TAGS.filter((tag) => !have.has(tag.name.toLowerCase())).map((tag) => ({
      projectId: project.id,
      ...tag,
    })),
    skipDuplicates: true,
  });
  await tx.dataTable.createMany({
    data: [{ projectId: project.id, name: project.name.slice(0, 120), columns: ['key'], rows: [] }],
    skipDuplicates: true,
  });
}
