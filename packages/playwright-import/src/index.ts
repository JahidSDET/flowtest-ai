import { parse } from '@babel/parser';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_TEST_ID_ATTRIBUTE,
  TestDefinitionSchema,
  hasNoChecks,
  type TestDefinition,
} from '@flowtest/test-format';
import { Interpreter, type FoundTest, type Scope, type SourceFile } from './interpreter.js';
import { inert, type ImportIssue } from './recorder.js';
import { TooLong, TooMuch } from './values.js';

export type { ImportIssue } from './recorder.js';
/** The files are too big or too deep to read. The message says what to do. */
export { TooMuch as ImportTooBigError } from './values.js';

export interface PlaywrightFile {
  /** The path or name, for example tests/login.spec.ts. Used to follow imports between the files. */
  path: string;
  content: string;
}
export interface ImportedTest {
  /** Stays the same for the same files, so a chosen test can be named in a second call. */
  key: string;
  file: string;
  line: number;
  name: string;
  tags: string[];
  /** Skipped (test.skip or test.fixme) in the file. */
  skipped: boolean;
  definition: TestDefinition;
  issues: ImportIssue[];
  /** False when nothing in the test checks a result. */
  hasChecks: boolean;
}
export interface PlaywrightImport {
  tests: ImportedTest[];
  /** Files that could not be read, or hold nothing to import. */
  problems: { file: string; message: string }[];
  /** Remarks about code outside the tests. */
  notes: ImportIssue[];
  /** {{names}} the tests use that must be set on the environment or the project. */
  variables: string[];
  /** The address in the Playwright config, when one was among the files. */
  baseUrl?: string;
}

const CODE = /\.[cm]?[jt]sx?$/i;
const CONFIG = /(^|\/)playwright[\w.-]*\.config\.[cm]?[jt]s$/i;

const cleanPath = (p: string) =>
  p
    .replace(/\\/g, '/')
    .split('/')
    .filter((x) => x && x !== '.' && x !== '..')
    .join('/');

/**
 * Turns plain Playwright test files into FlowTest tests. The files are parsed and followed as
 * text; none of their code is ever run, so files from anywhere are safe to pass in.
 */
export function importPlaywright(
  files: PlaywrightFile[],
  options: { /** The project's test id attribute. */ testIdAttribute?: string } = {},
): PlaywrightImport {
  const out: PlaywrightImport = { tests: [], problems: [], notes: [], variables: [] };
  const sources: SourceFile[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const path = cleanPath(f.path);
    if (!path || seen.has(path)) {
      out.problems.push({
        file: f.path,
        message: 'Two files have this name. Only the first was read.',
      });
      continue;
    }
    seen.add(path);
    try {
      if (/\.json$/i.test(path)) {
        sources.push({ path, code: f.content, json: JSON.parse(f.content) as unknown });
      } else if (CODE.test(path)) {
        const ast = parse(f.content, {
          sourceType: 'unambiguous',
          plugins: /\.[jt]sx$/i.test(path)
            ? ['typescript', 'jsx', 'decorators']
            : ['typescript', 'decorators'],
          errorRecovery: true,
          allowReturnOutsideFunction: true,
        });
        sources.push({ path, code: f.content, ast });
      } else if (/\.feature$/i.test(path)) {
        out.problems.push({
          file: path,
          message: 'BDD files (Given, When, Then) cannot be imported, only plain test() files.',
        });
      } else {
        out.problems.push({ file: path, message: 'Only .ts, .js and .json files can be read.' });
      }
    } catch (e) {
      const line = (e as { loc?: { line?: number } }).loc?.line;
      out.problems.push({
        file: path,
        message:
          e instanceof RangeError
            ? 'The code in this file is nested too deeply to read.'
            : `This file has a mistake${line ? ` on line ${String(line)}` : ''}, so it could not be read. Fix it and try again.`,
      });
    }
  }

  const reader = new Interpreter(sources, options.testIdAttribute ?? DEFAULT_TEST_ID_ATTRIBUTE);
  try {
    for (const s of sources.filter((x) => CONFIG.test(x.path))) {
      const c = reader.config(s.path);
      if (c.baseUrl && !c.baseUrl.includes('{{')) out.baseUrl ??= c.baseUrl;
      if (c.testIdAttribute && /^[a-z][\w-]*$/i.test(c.testIdAttribute))
        reader.testIdAttribute = c.testIdAttribute;
    }
    for (const s of sources) reader.runFile(s.path);
    const names = new Set<string>();
    for (const t of reader.tests) {
      try {
        out.tests.push(readOne(reader, t, names));
      } catch (e) {
        if (!(e instanceof TooLong)) throw e;
        out.problems.push({ file: t.file, message: `"${t.title}" was left out. ${e.message}` });
      }
    }
  } catch (e) {
    if (e instanceof RangeError) throw new TooMuch('This code is nested too deeply to read.');
    throw e;
  }
  // Only remarks from files that hold tests help; a helper's own setup does not matter by itself.
  const withTests = new Set(reader.tests.map((t) => t.file));
  out.notes = reader.loose.filter((x) => withTests.has(x.file)).slice(0, 50);
  const text = JSON.stringify(out.tests.map((t) => t.definition));
  out.variables = [...reader.envNames].filter((n) => text.includes(`{{${n}}}`)).sort();
  return out;
}

const TAG = /(?:^|\s)@([\w-]+)/g;

function readOne(reader: Interpreter, t: FoundTest, names: Set<string>): ImportedTest {
  const r = reader.readTest(t);
  const titles: string[] = [];
  const tags = [...t.tags, ...r.extraTags];
  let skipped = t.skipped || r.skipped;
  for (let s: Scope | undefined = t.scope; s; s = s.parent) {
    if (s.title) titles.unshift(s.title);
    tags.push(...s.tags);
    skipped ||= s.skipped;
  }
  const full = [...titles, t.title].join(' > ');
  for (const m of full.matchAll(TAG)) tags.push(m[1]!);
  const plain = full
    .replace(TAG, '')
    .replace(/\{\{|\}\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^> | >$/g, '');
  const base = (plain || 'Imported test').slice(0, 110);
  let name = base;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (${String(n)})`;
  names.add(name.toLowerCase());
  const definition = TestDefinitionSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    steps: r.finish(reader.gens),
  });
  return {
    key: `${t.file}:${name}`,
    file: t.file,
    line: t.line,
    name,
    tags: [
      ...new Set(tags.map((x) => inert(x).replace(/^@/, '').trim().slice(0, 40)).filter(Boolean)),
    ],
    skipped,
    definition,
    issues: r.issues,
    hasChecks: !hasNoChecks(definition.steps),
  };
}
