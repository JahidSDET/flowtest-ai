import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import {
  ImportTooBigError,
  importPlaywright,
  type ImportedTest,
  type PlaywrightFile,
} from '@flowtest/playwright-import';
import { describeStep } from '@flowtest/test-format';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';

const MAX_TESTS = 200;
/** Tests with lines that got no step carry this tag, so they are easy to find and finish. */
const FINISH_TAG = 'finish import';
const same = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
const count = (t: ImportedTest, level: 'missing' | 'changed') =>
  t.issues.filter((i) => i.level === level).length;

/** Turns plain Playwright test files into FlowTest tests. The files are read as text and never run. */
@Injectable()
export class PlaywrightImportService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(SuitesService) private readonly suites: SuitesService,
    @Inject(TestsService) private readonly tests: TestsService,
  ) {}

  private async read(userId: string, projectId: string, files: PlaywrightFile[]) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { kind: true, testIdAttribute: true },
    });
    if (project.kind === 'API')
      throw new UnprocessableEntityException(
        'Playwright tests can only be imported into a UI project. Open or create a UI project and import them there.',
      );
    try {
      return importPlaywright(files, { testIdAttribute: project.testIdAttribute });
    } catch (e) {
      if (e instanceof ImportTooBigError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
  }

  async preview(
    userId: string,
    projectId: string,
    input: C.PreviewPlaywrightInput,
  ): Promise<C.PlaywrightPreview> {
    const r = await this.read(userId, projectId, input.files);
    const names = await this.prisma.testCase.findMany({
      where: { projectId },
      select: { name: true },
    });
    const taken = new Set(names.map((n) => n.name.trim().toLowerCase()));
    return {
      tests: r.tests.map((t) => ({
        key: t.key,
        file: t.file,
        line: t.line,
        name: t.name,
        tags: t.tags,
        skipped: t.skipped,
        exists: taken.has(t.name.toLowerCase()),
        hasChecks: t.hasChecks,
        // The only notes an import adds are the marks for lines without a step.
        steps: t.definition.steps.map((s) =>
          s.type === 'addNote'
            ? { text: s.text, missing: true }
            : { text: describeStep(s), missing: false },
        ),
        issues: t.issues,
      })),
      problems: r.problems,
      notes: r.notes,
      variables: r.variables,
      baseUrl: r.baseUrl ?? null,
    };
  }

  async import(
    userId: string,
    projectId: string,
    input: C.ImportPlaywrightInput,
    viaClaude: boolean,
  ): Promise<C.PlaywrightResult> {
    const r = await this.read(userId, projectId, input.files);
    const keys = input.keys && new Set(input.keys);
    const chosen = r.tests.filter((t) => (keys ? keys.has(t.key) : !t.skipped));
    if (!chosen.length)
      throw new UnprocessableEntityException(
        r.tests.length
          ? 'None of the chosen tests are in these files. Look at the files again and choose.'
          : 'No Playwright tests were found in these files. Choose files with test(...) in them, such as login.spec.ts.',
      );
    if (chosen.length > MAX_TESTS)
      throw new UnprocessableEntityException(
        `Import at most ${String(MAX_TESTS)} tests at a time. Choose fewer tests or files.`,
      );
    const suites = new Map<string, { id: string; name: string }>();
    if (input.suiteId) {
      const s = await this.prisma.testSuite.findFirst({
        where: { id: input.suiteId, projectId },
        select: { id: true, name: true },
      });
      if (!s) throw new NotFoundException('That suite was not found in this project.');
      for (const t of chosen) suites.set(t.file, s);
    }
    const tagId = await this.tagIds(userId, projectId, chosen);
    const used = new Set(
      chosen
        .map((t) => JSON.stringify(t.definition))
        .join('\n')
        .match(/\{\{\w+\}\}/g),
    );
    const tests: C.PlaywrightResult['tests'] = [];
    for (const t of chosen) {
      let suite = suites.get(t.file);
      if (!suite) {
        suite = await this.suiteFor(userId, projectId, t.file);
        suites.set(t.file, suite);
      }
      const missing = count(t, 'missing');
      const made = await this.create(
        userId,
        projectId,
        {
          name: t.name,
          description: `Imported from ${t.file}, line ${String(t.line)}.`,
          suiteId: suite.id,
          tagIds: [...t.tags, ...(missing ? [FINISH_TAG] : [])].flatMap(
            (x) => tagId.get(x.toLowerCase()) ?? [],
          ),
          definition: t.definition,
          note: 'Imported from Playwright',
        },
        viaClaude,
      );
      tests.push({ id: made.id, name: made.name, missing, changed: count(t, 'changed') });
    }
    return {
      created: tests.length,
      suites: [...new Map([...suites.values()].map((s) => [s.id, s])).values()],
      tests,
      problems: r.problems,
      variables: r.variables.filter((v) => used.has(`{{${v}}}`)),
    };
  }

  /** tests/login.spec.ts goes into the suite "login"; importing again uses the same suite. */
  private async suiteFor(userId: string, projectId: string, file: string) {
    const name =
      file
        .split('/')
        .pop()!
        .replace(/(\.(spec|test|e2e))?\.[cm]?[jt]sx?$/i, '')
        .trim()
        .slice(0, 120) || 'Imported';
    const all = await this.prisma.testSuite.findMany({
      where: { projectId },
      select: { id: true, name: true },
    });
    const had = all.find((s) => same(s.name, name));
    if (had) return had;
    const made = await this.suites.create(userId, projectId, { name });
    return { id: made.id, name: made.name };
  }

  private async tagIds(userId: string, projectId: string, chosen: ImportedTest[]) {
    const want = new Set(chosen.flatMap((t) => t.tags).slice(0, 100));
    if (chosen.some((t) => count(t, 'missing'))) want.add(FINISH_TAG);
    const { items } = await this.suites.listTags(userId, projectId);
    const ids = new Map(items.map((x) => [x.name.toLowerCase(), x.id]));
    for (const name of want) {
      if (ids.has(name.toLowerCase())) continue;
      const tag = await this.suites.createTag(userId, projectId, { name });
      ids.set(name.toLowerCase(), tag.id);
    }
    return ids;
  }

  /** Test names are unique in a project, so a repeat gets (2), (3)... */
  private async create(
    userId: string,
    projectId: string,
    input: Parameters<TestsService['create']>[2],
    viaClaude: boolean,
  ) {
    for (let n = 1; n < 50; n++) {
      try {
        return await this.tests.create(
          userId,
          projectId,
          { ...input, name: n === 1 ? input.name : `${input.name.slice(0, 110)} (${String(n)})` },
          viaClaude,
        );
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
      }
    }
    throw new UnprocessableEntityException(`Too many tests are already named "${input.name}".`);
  }
}
