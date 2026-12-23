/** Kept in step with the API: 3 MB and 200 files in one import. */
const MAX_CHARS = 3_000_000;
const MAX_FILES = 200;
const MAX_FILE = 1_000_000;

const USEFUL = /\.([cm]?[jt]sx?|json|feature)$/i;
const NOISE =
  /(^|\/)(node_modules|\.git|\.next|dist|build|coverage|playwright-report|test-results|blob-report|\.auth)\//i;
const SETUP =
  /(^|\/)(package(-lock)?|storage-?state|auth|cookies|tsconfig[\w.-]*|\.eslintrc|\.prettierrc)\.json$|\.d\.ts$/i;

export interface TextFile {
  path: string;
  content: string;
}
const pathOf = (f: File) => f.webkitRelativePath || f.name;

/** Whether a chosen file can matter to a test. A whole project folder holds thousands that do not. */
export const isUseful = (path: string) =>
  USEFUL.test(path) && !NOISE.test(path) && !SETUP.test(path);

export async function readFiles(
  chosen: File[],
): Promise<{ files: TextFile[] } | { problem: 'nothing' | 'tooMany' | 'tooBig' }> {
  // Saved sign-ins (.auth, storageState) and big data files stay on the person's computer.
  const useful = chosen.filter((f) => isUseful(pathOf(f)) && f.size <= MAX_FILE);
  if (!useful.length) return { problem: 'nothing' };
  if (useful.length > MAX_FILES) return { problem: 'tooMany' };
  if (useful.reduce((n, f) => n + f.size, 0) > MAX_CHARS) return { problem: 'tooBig' };
  return {
    files: await Promise.all(
      useful.map(async (f) => ({ path: pathOf(f).slice(-300), content: await f.text() })),
    ),
  };
}
