import { ConflictException } from '@nestjs/common';

/** Names match when they are equal ignoring case and leading, trailing or repeated spaces. */
export const nameKey = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * Throws a 409 when `name` is already used by one of `existing` (the names in the same scope).
 * Checked in code, not by a database index, so a database that already holds duplicates still
 * migrates and keeps working: only new and renamed items are held to the rule.
 */
export function assertNameFree(name: string, existing: Iterable<string>, message: string): void {
  const wanted = nameKey(name);
  for (const other of existing) {
    if (nameKey(other) === wanted) throw new ConflictException(message);
  }
}
