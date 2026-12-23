import { describe, expect, it } from 'vitest';
import { isUseful, readFiles } from '../src/lib/playwright-files';

describe('files for a Playwright import', () => {
  it('keeps tests and helpers, and leaves the rest of a project behind', () => {
    const keep = ['tests/a.spec.ts', 'pages/login.js', 'data/users.json', 'playwright.config.ts'];
    const drop = [
      'app/node_modules/x/index.js',
      'app/playwright-report/data.json',
      'app/playwright/.auth/user.json',
      'package.json',
      'tests/storageState.json',
      'tsconfig.base.json',
      'logo.png',
      'types.d.ts',
    ];
    expect(keep.filter(isUseful)).toEqual(keep);
    expect(drop.filter(isUseful)).toEqual([]);
  });
  it('reads text, and says why nothing can be read', async () => {
    const spec = Object.assign(new File(['x'], 'a.spec.ts'), { text: async () => 'x' });
    expect(await readFiles([spec])).toEqual({ files: [{ path: 'a.spec.ts', content: 'x' }] });
    expect(await readFiles([new File([''], 'a.png')])).toEqual({ problem: 'nothing' });
    expect(await readFiles(Array.from({ length: 201 }, () => spec))).toEqual({
      problem: 'tooMany',
    });
  });
});
