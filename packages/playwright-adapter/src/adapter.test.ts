import { describe, expect, it } from 'vitest';
import { TestDefinitionSchema } from '@flowtest/test-format';
import { apiExportSample, sampleExport } from './fixtures.js';
import { ExportError, PLAYWRIGHT_VERSION, playwrightAdapter, type ExportInput } from './index.js';
import { expr, lit, slugify } from './text.js';

const generate = (input: ExportInput) => playwrightAdapter.generate(input);

describe('golden files', () => {
  const files = generate(sampleExport);
  it.each(files.map((f) => [f.path, f.content] as const))('%s', async (path, content) => {
    await expect(content).toMatchFileSnapshot(
      `./__golden__/sample/${path.replace(/^\./, 'dot-')}.golden`,
    );
  });
});

describe('API steps export', () => {
  const files = generate(apiExportSample);
  it.each(
    files
      .filter((f) => f.path.endsWith('.ts') && !f.path.includes('config'))
      .map((f) => [f.path, f.content] as const),
  )('%s', async (path, content) => {
    await expect(content).toMatchFileSnapshot(`./__golden__/api/${path}.golden`);
  });
  it('keeps the API helpers out of exports that have no API steps', () => {
    const support = generate(sampleExport).find((f) => f.path === 'support/flowtest.ts')!;
    expect(support.content).not.toContain('sendApi');
  });
  it('never writes the token value', () => {
    for (const f of files) expect(f.content).not.toContain('sk-live');
  });
});

describe('locator code', () => {
  const withLocators = (locators: object[], testIdAttribute?: string): ExportInput => ({
    ...sampleExport,
    ...(testIdAttribute ? { testIdAttribute } : {}),
    tests: [
      {
        ...sampleExport.tests[0]!,
        dataTable: null,
        definition: {
          schemaVersion: 2,
          steps: [{ id: 's1', type: 'click', target: { locators } }],
        } as ExportInput['tests'][number]['definition'],
      },
    ],
    stepGroups: [],
  });
  const spec = (i: ExportInput) => generate(i).find((f) => f.path.endsWith('.spec.ts'))!.content;
  it.each([
    [{ kind: 'role', value: 'button', name: 'Save', exact: true }, "{ name: 'Save', exact: true }"],
    [{ kind: 'label', value: 'Email', exact: true }, "getByLabel('Email', { exact: true })"],
    [{ kind: 'placeholder', value: 'Search' }, "getByPlaceholder('Search')"],
    [{ kind: 'altText', value: 'Logo' }, "getByAltText('Logo')"],
    [{ kind: 'title', value: 'Close', exact: true }, "getByTitle('Close', { exact: true })"],
    [{ kind: 'text', value: 'Hi', exact: true }, "getByText('Hi', { exact: true })"],
  ])('writes %j', (locator, code) => {
    expect(spec(withLocators([locator]))).toContain(code);
  });
  it('ranks placeholder, alt text and title above text and CSS', () => {
    const out = spec(
      withLocators([
        { kind: 'css', value: '#q' },
        { kind: 'text', value: 'Go' },
        { kind: 'title', value: 'Search box' },
        { kind: 'placeholder', value: 'Search' },
      ]),
    );
    expect(out).toContain("getByPlaceholder('Search')");
  });
  it('sets the project test id attribute in the config only when it is not data-testid', () => {
    const config = (i: ExportInput) => generate(i).find((f) => f.path === 'playwright.config.ts')!;
    expect(config(withLocators([{ kind: 'testId', value: 'a' }])).content).not.toContain(
      'testIdAttribute',
    );
    expect(config(withLocators([{ kind: 'testId', value: 'a' }], 'data-cy')).content).toContain(
      'testIdAttribute: "data-cy"',
    );
  });
});

describe('sample fixture', () => {
  it('is valid test format', () => {
    for (const t of sampleExport.tests)
      expect(() => TestDefinitionSchema.parse(t.definition)).not.toThrow();
  });
  it('is stable: exporting twice gives identical files', () => {
    expect(generate(sampleExport)).toEqual(generate(sampleExport));
  });
  it('pins one Playwright version', () => {
    const pkg = generate(sampleExport).find((f) => f.path === 'package.json')!;
    expect(JSON.parse(pkg.content).devDependencies['@playwright/test']).toBe(PLAYWRIGHT_VERSION);
  });
});

describe('secrets', () => {
  it('never put a secret value in the export', () => {
    const input: ExportInput = {
      ...sampleExport,
      variables: [{ key: 'API_TOKEN', value: 'sk-live-should-not-appear', isSecret: true }],
    };
    for (const f of generate(input)) expect(f.content).not.toContain('sk-live-should-not-appear');
    const support = generate(input).find((f) => f.path === 'support/flowtest.ts')!;
    expect(support.content).toContain("process.env['API_TOKEN']");
    expect(generate(input).find((f) => f.path === '.env.example')!.content).toContain('API_TOKEN=');
  });
});

describe('quoting', () => {
  it('escapes quotes, backslashes and newlines in plain strings', () => {
    expect(lit("it's a \\ test\nline")).toBe('"it\'s a \\\\ test\\nline"');
    expect(lit('plain')).toBe("'plain'");
    expect(lit('both \' and "')).toBe("'both \\' and \"'");
  });
  it('turns {{variables}} into template literals and escapes the rest', () => {
    expect(expr('{{baseUrl}}/a`b${c}')).toBe('`${vars.baseUrl}/a\\`b\\${c}`');
    expect(expr('{{email}}')).toBe('vars.email');
    expect(expr('no variables')).toBe("'no variables'");
  });
  it('makes safe file names', () => {
    expect(slugify('Ünïcode & spaces!', 'x')).toBe('unicode-spaces');
    expect(slugify('***', 'x')).toBe('x');
  });
  it('keeps hostile step text out of code position', () => {
    const files = generate({
      ...sampleExport,
      tests: [
        {
          id: 'x',
          name: "Evil '); process.exit(1); //",
          version: 1,
          definition: {
            schemaVersion: 1,
            steps: [{ id: 's', type: 'navigate', url: "'); process.exit(1); //\n" }],
          },
        },
      ],
    });
    const spec = files.find((f) => f.path.startsWith('tests/'))!.content;
    expect(spec).toContain('await page.goto("\'); process.exit(1); //\\n");');
    expect(spec).toContain('test("Evil \'); process.exit(1); //"');
  });
});

describe('problems the user can fix', () => {
  const one = sampleExport.tests[0]!;
  it('rejects an empty export', () => {
    expect(() => generate({ ...sampleExport, tests: [] })).toThrow(/no tests/);
  });
  it('rejects a missing step group', () => {
    expect(() => generate({ ...sampleExport, stepGroups: [] })).toThrow(ExportError);
  });
  it('rejects a step group that runs itself', () => {
    const loop = {
      id: 'loop',
      name: 'Loop',
      steps: [{ id: 'l', type: 'useStepGroup' as const, stepGroupId: 'loop' }],
    };
    expect(() =>
      generate({
        ...sampleExport,
        stepGroups: [loop],
        tests: [
          {
            ...one,
            definition: {
              schemaVersion: 1,
              steps: [{ id: 'u', type: 'useStepGroup', stepGroupId: 'loop' }],
            },
          },
        ],
      }),
    ).toThrow(/runs itself/);
  });
  it('rejects a deleted or empty data table', () => {
    const t2 = sampleExport.tests[1]!;
    expect(() => generate({ ...sampleExport, tests: [{ ...t2, dataTable: null }] })).toThrow(
      /no longer exists/,
    );
    expect(() =>
      generate({
        ...sampleExport,
        tests: [{ ...t2, dataTable: { name: 'T', columns: ['a'], rows: [] } }],
      }),
    ).toThrow(/no rows/);
  });
  it('gives two tests with the same name different files', () => {
    const paths = generate({ ...sampleExport, tests: [one, { ...one, id: 'dup' }] })
      .map((f) => f.path)
      .filter((p) => p.startsWith('tests/'));
    expect(new Set(paths).size).toBe(2);
  });
});

describe('If and Repeat blocks in the export', () => {
  it('turns blocks into if / else / for code', async () => {
    const { stepCode } = await import('./steps.js');
    const ctx = { groupFn: () => undefined, groupName: () => undefined };
    const target = { locators: [{ kind: 'label' as const, value: 'Email' }] };
    const code = [
      { id: 'a', type: 'if' as const, condition: { kind: 'visible' as const, target, text: '' } },
      { id: 'b', type: 'else' as const },
      { id: 'c', type: 'repeat' as const, times: 4, until: target },
      { id: 'd', type: 'end' as const },
      { id: 'e', type: 'end' as const },
    ]
      .flatMap((s) => stepCode(s, ctx))
      .filter((l) => !l.startsWith('//'));
    expect(code.join('\n')).toContain("if (await page.getByLabel('Email').first().waitFor");
    expect(code).toContain('} else {');
    expect(code).toContain('for (let round = 0; round < 4; round++) {');
    expect(code.filter((l) => l === '}')).toHaveLength(2);
  });
});

describe('request headers export', () => {
  const withHeaders: ExportInput = {
    ...sampleExport,
    requestHeaders: [
      { name: 'X-Env', action: 'set', value: 'staging' },
      { name: 'Authorization', action: 'set', value: null },
      { name: 'X-Gone', action: 'remove', value: '' },
    ],
    tests: [
      {
        ...sampleExport.tests[0]!,
        definition: {
          ...sampleExport.tests[0]!.definition,
          headers: [{ name: 'X-Feature', action: 'set', value: '{{flag}}', enabled: true }],
        },
      },
    ],
  };
  const files = playwrightAdapter.generate(withHeaders);
  const file = (p: string) => files.find((f) => f.path === p)!.content;

  it('sends set headers from the config and keeps secrets in .env', () => {
    expect(file('playwright.config.ts')).toContain('extraHTTPHeaders: requestHeaders');
    expect(file('support/flowtest.ts')).toContain(`'X-Env': 'staging'`);
    expect(file('support/flowtest.ts')).toContain(`process.env['HEADER_AUTHORIZATION']`);
    expect(file('support/flowtest.ts')).not.toContain('X-Gone');
    expect(file('.env.example')).toContain('HEADER_AUTHORIZATION=');
  });
  it('writes a test override as test.use', () => {
    const spec = files.find((f) => f.path.endsWith('.spec.ts'))!.content;
    expect(spec).toContain('headersWith');
    expect(spec).toContain(`'X-Feature': '{{flag}}'`);
  });
  it('leaves the files alone when there are no headers', () => {
    expect(
      generate(sampleExport).find((f) => f.path === 'playwright.config.ts')!.content,
    ).not.toContain('extraHTTPHeaders');
  });
});
