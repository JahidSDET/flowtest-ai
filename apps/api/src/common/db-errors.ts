/** True for Prisma's "unique constraint failed" error, without importing Prisma's error classes. */
export const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';

/** True for Prisma's "record to delete or update not found" error, for example when a second request deletes the same row at the same moment. */
export const isRecordNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2025';
