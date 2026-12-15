/** True for Prisma's "unique constraint failed" error, without importing Prisma's error classes. */
export const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';
