import { describe, expect, it } from 'vitest';
import { ciFiles } from './ci.js';

describe('ciFiles', () => {
  const o = { folder: 'playwright', secrets: ['PASSWORD'], branch: 'main' };
  it('writes nothing for none', () => expect(ciFiles('none', o)).toEqual([]));
  it('writes a GitHub workflow at the repo root that runs the framework folder', () => {
    const [f] = ciFiles('github', o);
    expect(f!.path).toBe('.github/workflows/flowtest-playwright.yml');
    expect(f!.content).toContain('working-directory: playwright');
    expect(f!.content).toContain('PASSWORD: ${{ secrets.PASSWORD }}');
    expect(f!.content).toContain('BASE_URL: ${{ vars.BASE_URL }}');
    expect(f!.content).toContain("paths: ['playwright/**']");
    expect(f!.content).not.toMatch(/flowtest\s+(cli|run)/i);
  });
  it('writes a GitLab pipeline at the repo root', () => {
    const [f] = ciFiles('gitlab', o);
    expect(f!.path).toBe('.gitlab-ci.yml');
    expect(f!.content).toContain('cd playwright');
  });
});
