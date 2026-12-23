import { beforeEach, describe, expect, it } from 'vitest';
import { allows, scopesFor, targetOf } from '../src/auth/token-scopes.js';
import { TOKEN_LIMITS, resetTokenLimits, takeToken } from '../src/auth/token-limit.js';

describe('API token scopes', () => {
  it('write scope may add and change environments, read scope may not', () => {
    expect(allows(['write'], 'POST', '/projects/p1/environments')).toBe(true);
    expect(allows(['write'], 'PATCH', '/environments/e1')).toBe(true);
    expect(allows(['write'], 'DELETE', '/environments/e1')).toBe(false);
    expect(allows(['read'], 'POST', '/projects/p1/environments')).toBe(false);
    for (const path of [
      '/projects/p1/pages',
      '/projects/p1/step-groups',
      '/projects/p1/data-tables',
      '/projects/p1/playwright/preview',
      '/projects/p1/playwright/import',
      '/pages/pg1/elements',
    ]) {
      expect(allows(['write'], 'POST', path)).toBe(true);
      expect(allows(['read'], 'POST', path)).toBe(false);
    }
    // Changing or deleting existing library items still needs a signed-in person.
    expect(allows(['write'], 'PATCH', '/pages/pg1')).toBe(false);
    expect(allows(['write'], 'PATCH', '/data-tables/d1')).toBe(false);
    expect(allows(['write'], 'DELETE', '/step-groups/g1')).toBe(false);
    expect(allows(['write'], 'POST', '/step-groups/g1/versions')).toBe(false);
    expect(allows(['read'], 'PATCH', '/environments/e1')).toBe(false);
    expect(allows(['write'], 'PUT', '/environments/e1/headers')).toBe(true);
    expect(allows(['read'], 'PUT', '/environments/e1/headers')).toBe(false);
    expect(allows(['read'], 'GET', '/environments/e1/headers')).toBe(true);
    expect(allows(['run'], 'PATCH', '/environments/e1')).toBe(false);
  });

  it('write scope may create projects, read and run may not', () => {
    expect(allows(['write'], 'POST', '/projects')).toBe(true);
    expect(allows(['read'], 'POST', '/projects')).toBe(false);
    expect(allows(['run'], 'POST', '/projects')).toBe(false);
    expect(allows(['write'], 'DELETE', '/projects/p1')).toBe(false);
  });

  it('read scope may look at pages and elements; write scope may only add new ones', () => {
    expect(allows(['read'], 'GET', '/projects/p1/elements')).toBe(true);
    expect(allows(['read'], 'GET', '/projects/p1/pages')).toBe(true);
    expect(allows(['read'], 'GET', '/pages/pg1')).toBe(true);
    expect(allows(['run'], 'GET', '/pages/pg1')).toBe(false);
    expect(allows(['read'], 'POST', '/projects/p1/pages')).toBe(false);
    expect(allows(['read'], 'POST', '/pages/pg1/elements')).toBe(false);
    expect(allows(['write'], 'POST', '/projects/p1/pages')).toBe(true);
    expect(allows(['write'], 'POST', '/pages/pg1/elements')).toBe(true);
    expect(allows(['write'], 'POST', '/projects/p1/organize/apply')).toBe(false);
    expect(targetOf('/pages/pg1')).toEqual({ kind: 'page', id: 'pg1' });
  });

  it('looking at a page needs the run scope; approving a Claude test needs a signed-in person', () => {
    expect(allows(['run'], 'POST', '/projects/p1/page-looks')).toBe(true);
    expect(allows(['read'], 'POST', '/projects/p1/page-looks')).toBe(false);
    for (const scopes of [['read'], ['write'], ['run']] as const)
      expect(allows(scopes, 'POST', '/tests/t1/review')).toBe(false);
  });

  it('run scope keeps the CI behaviour and nothing more', () => {
    for (const [m, p] of [
      ['POST', '/tests/t1/runs'],
      ['POST', '/suites/s1/runs'],
      ['POST', '/projects/p1/tag-runs'],
      ['GET', '/runs/r1'],
      ['GET', '/runs/r1/events'],
      ['POST', '/runs/r1/cancel'],
      ['GET', '/suite-runs/r1/report'],
      ['GET', '/projects/p1/runs'],
    ] as const)
      expect(allows(['run'], m, p), `${m} ${p}`).toBe(true);
    for (const [m, p] of [
      ['GET', '/projects'],
      ['GET', '/projects/p1/tests'],
      ['GET', '/tests/t1'],
      ['POST', '/projects/p1/tests'],
      ['PATCH', '/tests/t1'],
      ['GET', '/me'],
      ['DELETE', '/tests/t1'],
    ] as const)
      expect(allows(['run'], m, p), `${m} ${p}`).toBe(false);
  });

  it('read scope looks but never changes or starts anything', () => {
    expect(allows(['read'], 'GET', '/projects')).toBe(true);
    expect(allows(['read'], 'GET', '/projects/p1/tests')).toBe(true);
    expect(allows(['read'], 'GET', '/tests/t1/versions/3')).toBe(true);
    expect(allows(['read'], 'GET', '/runs/r1')).toBe(true);
    expect(allows(['read'], 'GET', '/tests/t1/runs')).toBe(true);
    expect(allows(['read'], 'POST', '/tests/t1/runs')).toBe(false);
    expect(allows(['read'], 'POST', '/projects/p1/tests')).toBe(false);
    expect(allows(['read'], 'GET', '/projects/p1/variables')).toBe(false);
    expect(allows(['read'], 'GET', '/organizations/o1/api-tokens')).toBe(false);
  });

  it('write scope changes tests and suites, reads too, and still cannot delete or start runs', () => {
    expect(allows(['write'], 'POST', '/projects/p1/tests')).toBe(true);
    expect(allows(['write'], 'POST', '/projects/p1/suites')).toBe(true);
    expect(allows(['write'], 'PATCH', '/tests/t1')).toBe(true);
    expect(allows(['write'], 'POST', '/tests/t1/versions')).toBe(true);
    expect(allows(['write'], 'GET', '/tests/t1')).toBe(true);
    expect(allows(['write'], 'DELETE', '/tests/t1')).toBe(false);
    expect(allows(['write'], 'DELETE', '/projects/p1')).toBe(false);
    expect(allows(['write'], 'POST', '/tests/t1/runs')).toBe(false);
    expect(allows(['write', 'run'], 'POST', '/tests/t1/runs')).toBe(true);
    expect(scopesFor('POST', '/projects/p1/tests/bulk')).toEqual([]);
  });

  it('finds the project a call is about', () => {
    expect(targetOf('/projects/p1/tests')).toEqual({ kind: 'project', id: 'p1' });
    expect(targetOf('/tests/t1/versions/2')).toEqual({ kind: 'test', id: 't1' });
    expect(targetOf('/runs/r1/events')).toEqual({ kind: 'run', id: 'r1' });
    expect(targetOf('/projects')).toEqual({ kind: 'none' });
  });
});

describe('API token rate limits', () => {
  beforeEach(resetTokenLimits);
  it('limits starting runs harder than reading', () => {
    for (let i = 0; i < TOKEN_LIMITS.run; i++) takeToken('t', 'POST', '/tests/x/runs');
    expect(() => takeToken('t', 'POST', '/tests/x/runs')).toThrow(/too many run starts/);
    expect(() => takeToken('t', 'GET', '/runs/x')).not.toThrow();
    expect(() => takeToken('other', 'POST', '/tests/x/runs')).not.toThrow();
  });
  it('forgets calls after a minute', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < TOKEN_LIMITS.write; i++) takeToken('t', 'PATCH', '/tests/x', t0);
    expect(() => takeToken('t', 'PATCH', '/tests/x', t0 + 1000)).toThrow();
    expect(() => takeToken('t', 'PATCH', '/tests/x', t0 + 61_000)).not.toThrow();
  });
});
