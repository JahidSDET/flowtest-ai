import { describe, expect, it } from 'vitest';
import { matchesQuery, paletteActions, projectIdFromPath } from '../src/lib/palette';

describe('command palette helpers', () => {
  it('finds the project from the address', () => {
    expect(projectIdFromPath('/projects/abc/tests/xyz')).toBe('abc');
    expect(projectIdFromPath('/projects')).toBeNull();
    expect(projectIdFromPath('/settings')).toBeNull();
  });
  it('offers project actions only inside a project and records in that project', () => {
    const outside = paletteActions(null).map((a) => a.id);
    expect(outside).not.toContain('new-test');
    expect(paletteActions(null).find((a) => a.id === 'record')?.href).toBe('/recorder');
    const inside = paletteActions('p1');
    expect(inside.map((a) => a.id)).toContain('new-test');
    expect(inside.find((a) => a.id === 'record')?.href).toBe('/projects/p1/record');
  });
  it('marks admin-only actions', () => {
    const admin = paletteActions(null)
      .filter((a) => a.adminOnly)
      .map((a) => a.id);
    expect(admin).toEqual(['go-ai', 'go-health', 'go-transfer']);
  });
  it('matches when every typed word is present, in any order', () => {
    expect(matchesQuery('Start recording create', 'rec start')).toBe(true);
    expect(matchesQuery('Start recording', 'export')).toBe(false);
    expect(matchesQuery('anything', '')).toBe(true);
  });
});
