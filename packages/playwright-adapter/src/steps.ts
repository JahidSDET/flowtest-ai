import {
  describeExtract,
  describeStep,
  extractRegex,
  SWIPE_DISTANCES,
  type Condition,
  type ExtractChoice,
  type Locator,
  type Step,
  type Target,
  uploadMimeType,
} from '@flowtest/test-format';
import { comment, expr, lit, randomCall } from './text.js';

/** The exporter picks the most stable locator; the recorder already ranks them, this keeps hand-edited tests in order too. */
const RANK = ['testId', 'role', 'label', 'placeholder', 'altText', 'title', 'text', 'css'] as const;

/** Pinned locators first (a person chose them), then by stability. */
export function rankLocators(t: Target): Locator[] {
  return [...t.locators].sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) || RANK.indexOf(a.kind) - RANK.indexOf(b.kind),
  );
}

export function bestLocator(t: Target): Locator {
  return rankLocators(t)[0]!;
}

const exactOpt = (l: Locator) => (l.exact ? '{ exact: true }' : '');

/** Playwright code that finds a target on `page` (inside a page class it is written on `this.page`). */
export function locatorExpr(t: Target): string {
  return locatorCode(t);
}

function locatorCode(t: Target): string {
  const l = bestLocator(t);
  switch (l.kind) {
    case 'testId':
      return `page.getByTestId(${expr(l.value)})`;
    case 'role': {
      const opts = [
        ...(l.name ? [`name: ${expr(l.name)}`] : []),
        ...(l.name && l.exact ? ['exact: true'] : []),
      ];
      return opts.length
        ? `page.getByRole(${lit(l.value)} as Role, { ${opts.join(', ')} })`
        : `page.getByRole(${lit(l.value)} as Role)`;
    }
    case 'label':
      return `page.getByLabel(${[expr(l.value), exactOpt(l)].filter(Boolean).join(', ')})`;
    case 'placeholder':
      return `page.getByPlaceholder(${[expr(l.value), exactOpt(l)].filter(Boolean).join(', ')})`;
    case 'altText':
      return `page.getByAltText(${[expr(l.value), exactOpt(l)].filter(Boolean).join(', ')})`;
    case 'title':
      return `page.getByTitle(${[expr(l.value), exactOpt(l)].filter(Boolean).join(', ')})`;
    case 'text':
      return `page.getByText(${[expr(l.value), exactOpt(l)].filter(Boolean).join(', ')})`;
    case 'css':
      return `page.locator(${expr(l.value)})`;
  }
}

/** What an exported test with touch steps acts as when the project does not use a phone by default. */
export const DEFAULT_PHONE = 'Pixel 10';

export interface StepContext {
  /** Function name for each step group id. */
  groupFn: (id: string) => string | undefined;
  groupName: (id: string) => string | undefined;
  /** The phone the exported tests act as (a Playwright device name). */
  phone?: string | undefined;
  /** Page-object style: the expression for a step target that uses a page element, e.g. loginPage.signInButton. */
  elementExpr?: (t: Target) => string | undefined;
  /** Name of the exported function for a custom step or check (`id@version`). */
  customFn?: (key: string) => string | undefined;
}

/** Playwright code for one step, preceded by its plain-language sentence. */
const globalNote = (name: string) =>
  `// "${name}" is also saved for other tests when run in FlowTest; an exported project keeps it in vars only.`;

/** Cuts the chosen part out of a variable, the way FlowTest does: one regular expression and the group that holds the answer. */
function keepCode(
  variable: string,
  keep: ExtractChoice,
  name: string,
  allowEmpty = false,
): string[] {
  const { source, group } = extractRegex(keep);
  const m = `m_${name}`;
  return [
    '{',
    `const ${m} = new RegExp(${lit(source)}).exec(${variable});`,
    ...(allowEmpty
      ? []
      : [
          `if (!${m}) throw new Error(${lit(`Could not find ${describeExtract(keep)} in the text.`)});`,
        ]),
    `${variable} = ((${m}?.[${String(group)}] ?? ${m}?.[0]) ?? '').trim();`,
    '}',
  ];
}

export function stepCode(step: Step, ctx: StepContext): string[] {
  const sentence = comment(describeStep(step, { stepGroup: ctx.groupName }));
  return [`// ${sentence}`, ...body(step, ctx)];
}

const loc = (t: Target, ctx: StepContext) => ctx.elementExpr?.(t) ?? locatorCode(t);

function body(s: Step, ctx: StepContext): string[] {
  switch (s.type) {
    case 'navigate':
      return [`await page.goto(${expr(s.url)});`];
    case 'click':
      return [`await ${loc(s.target, ctx)}.click();`];
    case 'fill':
      return [`await ${loc(s.target, ctx)}.fill(${expr(s.value)});`];
    case 'select':
      return [`await ${loc(s.target, ctx)}.selectOption({ label: ${expr(s.option)} });`];
    case 'check':
      return [`await ${loc(s.target, ctx)}.setChecked(${String(s.checked)});`];
    case 'hover':
      return [`await ${loc(s.target, ctx)}.hover();`];
    case 'dragDrop':
      return [`await ${loc(s.target, ctx)}.dragTo(${loc(s.to, ctx)});`];
    case 'switchTab':
      return [
        '{',
        '  const tabs = page.context().pages().filter((p) => !p.isClosed());',
        s.urlContains
          ? `  const found = tabs.reverse().find((p) => p.url().includes(${expr(s.urlContains)}));`
          : s.which === 'first'
            ? '  const found = tabs[0];'
            : "  const found = tabs.at(-1) !== page ? tabs.at(-1) : await page.context().waitForEvent('page');",
        "  if (!found) throw new Error('The tab to switch to is not open.');",
        "  await found.waitForLoadState('domcontentloaded');",
        '  page = found;',
        '}',
      ];
    case 'closeTab':
      return [
        '{',
        '  const closing = page;',
        '  page = page.context().pages().find((p) => p !== closing && !p.isClosed())!;',
        '  await closing.close();',
        '}',
      ];
    case 'doubleTap':
      return [`await doubleTap(${loc(s.target, ctx)});`];
    case 'longPress':
      return [`await longPress(${loc(s.target, ctx)}, ${String(s.milliseconds)});`];
    case 'swipe': {
      const options = [
        ...(s.target ? [`on: ${loc(s.target, ctx)}`] : []),
        ...(s.distance === 'normal' ? [] : [`percent: ${String(SWIPE_DISTANCES[s.distance])}`]),
      ];
      return [
        `await swipe(page, ${lit(s.direction)}${options.length ? `, { ${options.join(', ')} }` : ''});`,
      ];
    }
    case 'rotate':
      return [`await rotate(page, ${lit(s.orientation)}, ${lit(ctx.phone ?? DEFAULT_PHONE)});`];
    case 'uploadFile': {
      const f = s.file;
      const data =
        f.encoding === 'base64'
          ? `Buffer.from(${lit(f.content)}, 'base64')`
          : `Buffer.from(${expr(f.content)}, 'utf8')`;
      return [
        `await ${loc(s.target, ctx)}.setInputFiles({ name: ${lit(f.name)}, mimeType: ${lit(uploadMimeType(f))}, buffer: ${data} });`,
      ];
    }
    case 'downloadFile': {
      const lines = [
        `const [download] = await Promise.all([page.waitForEvent('download'), ${loc(s.target, ctx)}.click()]);`,
        'const downloadName = download.suggestedFilename();',
      ];
      if (s.fileName)
        lines.push(
          s.fileNameMatch === 'equals'
            ? `expect(downloadName).toBe(${expr(s.fileName)});`
            : `expect(downloadName).toContain(${expr(s.fileName)});`,
        );
      if (s.extension)
        lines.push(
          `expect(downloadName.toLowerCase()).toMatch(/\\.${s.extension.toLowerCase()}$/);`,
        );
      if (s.minBytes !== undefined || s.maxBytes !== undefined) {
        lines.push(
          "const downloadSize = (await (await import('node:fs/promises')).stat(await download.path())).size;",
        );
        if (s.minBytes !== undefined)
          lines.push(`expect(downloadSize).toBeGreaterThanOrEqual(${String(s.minBytes)});`);
        if (s.maxBytes !== undefined)
          lines.push(`expect(downloadSize).toBeLessThanOrEqual(${String(s.maxBytes)});`);
      }
      if (s.saveName) lines.push(`vars.${s.saveName} = downloadName;`);
      return ['{', ...lines, '}'];
    }
    case 'pressKey':
      return [
        s.target
          ? `await ${loc(s.target, ctx)}.press(${lit(s.key)});`
          : `await page.keyboard.press(${lit(s.key)});`,
      ];
    case 'waitFor':
      return [
        s.target
          ? `await ${loc(s.target, ctx)}.waitFor();`
          : `await page.waitForTimeout(${String(s.milliseconds ?? 1000)});`,
      ];
    case 'assertVisible':
      return [`await expect(${loc(s.target, ctx)}).toBeVisible();`];
    case 'assertText':
      return [
        s.match === 'equals'
          ? `await expect(${loc(s.target, ctx)}).toHaveText(${expr(s.text)});`
          : `await expect(${loc(s.target, ctx)}).toContainText(${expr(s.text)});`,
      ];
    case 'assertUrl':
      return [
        s.match === 'equals'
          ? `await expect(page).toHaveURL(${expr(s.url)});`
          : `await expect(page).toHaveURL(containing(${expr(s.url)}));`,
      ];
    case 'assertTitle':
      return [
        s.match === 'equals'
          ? `await expect(page).toHaveTitle(${expr(s.text)});`
          : `await expect(page).toHaveTitle(containing(${expr(s.text)}));`,
      ];
    case 'assertValue':
      return [`await expect(${loc(s.target, ctx)}).toHaveValue(${expr(s.value)});`];
    case 'assertHidden':
      return [`await expect(${loc(s.target, ctx)}).toBeHidden();`];
    case 'assertCount':
      return [
        s.compare === 'equals'
          ? `await expect(${loc(s.target, ctx)}).toHaveCount(${String(s.count)});`
          : `await expect.poll(() => ${loc(s.target, ctx)}.count()).${s.compare === 'atLeast' ? 'toBeGreaterThanOrEqual' : 'toBeLessThanOrEqual'}(${String(s.count)});`,
      ];
    case 'assertDisabled':
      return [
        `await expect(${loc(s.target, ctx)}).${s.state === 'disabled' ? 'toBeDisabled' : 'toBeEnabled'}();`,
      ];
    case 'useStepGroup': {
      const fn = ctx.groupFn(s.stepGroupId);
      return fn
        ? [`page = await ${fn}(page, vars);`]
        : [`// Test step group not found: ${s.stepGroupId}`];
    }
    case 'setVariable':
      return [`vars.${s.name} = ${expr(s.value)};`];
    case 'generateValue': {
      const { kind, name, type: _t, id: _i, note: _n, ...options } = s;
      void [_t, _i, _n];
      return [`vars.${name} = ${randomCall(kind, options)};`];
    }
    case 'addNote':
      return [`test.info().annotations.push({ type: 'note', description: ${expr(s.text)} });`];
    case 'saveValue':
      return [
        `vars.${s.name} = (await ${loc(s.target, ctx)}.${s.source === 'value' ? 'inputValue' : 'innerText'}()).trim();`,
        ...(s.keep ? keepCode(`vars.${s.name}`, s.keep, s.name) : []),
        ...(s.saveGlobal ? [globalNote(s.name)] : []),
      ];
    case 'extractText':
      return [
        `vars.${s.name} = ${expr(s.source)};`,
        ...keepCode(`vars.${s.name}`, s.keep, s.name, s.whenMissing === 'empty'),
        ...(s.saveGlobal ? [globalNote(s.name)] : []),
      ];
    case 'apiToken':
      return apiTokenCode(s);
    case 'apiRequest':
      return apiRequestCode(s);
    case 'callApiTest':
      return [
        `// The API test "${(s.testName ?? s.testId).replace(/[\r\n]/g, ' ')}" runs inside FlowTest only: add its requests here, or export that API project and run it first.`,
      ];
    case 'custom': {
      const fn = ctx.customFn?.(`${s.itemId}@${String(s.version)}`);
      if (!fn)
        return [
          `// Custom ${s.kind} "${s.name.replace(/[\r\n]/g, ' ')}" is not available: publish it again and export.`,
        ];
      const inputs = Object.entries(s.inputs)
        .map(([k, val]) => `${lit(k)}: ${expr(val)}`)
        .join(', ');
      return [`await ${fn}(page, vars, { ${inputs} });`];
    }
    case 'if':
      return [`if (${conditionCode(s.condition, ctx)}) {`];
    case 'else':
      return ['} else {'];
    case 'repeat':
      return [
        `for (let round = 0; round < ${String(s.times)}; round++) {`,
        ...(s.until ? [`if (await ${loc(s.until, ctx)}.first().isVisible()) break;`] : []),
      ];
    case 'end':
      return ['}'];
    case 'apiAssert':
      return [
        `await checkApi(page, { check: ${lit(s.check)}, path: ${expr(s.path)}, compare: ${lit(s.compare)}, expected: ${expr(s.expected)} });`,
      ];
  }
}

function conditionCode(c: Condition, ctx: StepContext): string {
  const at = (t: Target | undefined) => (t ? `${loc(t, ctx)}.first()` : 'page');
  switch (c.kind) {
    case 'visible':
      return `await ${at(c.target)}.waitFor({ state: 'visible', timeout: 2000 }).then(() => true, () => false)`;
    case 'notVisible':
      return `!(await ${at(c.target)}.isVisible())`;
    case 'textContains':
      return `((await ${at(c.target)}.textContent().catch(() => null)) ?? '').includes(${expr(c.text)})`;
    case 'urlContains':
      return `page.url().includes(${expr(c.text)})`;
    case 'variableEquals':
      return `(vars[${lit(c.name ?? '')}] ?? '') === ${expr(c.text)}`;
  }
}

const pairs = (list: { name: string; value: string }[]) =>
  `{ ${list.map((p) => `${lit(p.name)}: ${expr(p.value)}`).join(', ')} }`;

function apiRequestCode(s: Extract<Step, { type: 'apiRequest' }>): string[] {
  const fields = [`method: ${lit(s.method)}`, `url: ${expr(s.url)}`];
  if (s.timeoutSeconds) fields.push(`timeoutMs: ${String(s.timeoutSeconds * 1000)}`);
  if (s.followRedirects === false) fields.push('followRedirects: false');
  if (s.headers.length) fields.push(`headers: ${pairs(s.headers)}`);
  if (s.query.length) fields.push(`query: ${pairs(s.query)}`);
  if (s.body) fields.push(`body: { kind: ${lit(s.body.kind)}, content: ${expr(s.body.content)} }`);
  if (s.auth) {
    const a = s.auth;
    fields.push(
      a.kind === 'bearer'
        ? `auth: { kind: 'bearer', token: ${expr(a.token)} }`
        : a.kind === 'basic'
          ? `auth: { kind: 'basic', username: ${expr(a.username)}, password: ${expr(a.password)} }`
          : `auth: { kind: 'apiKey', name: ${expr(a.name)}, value: ${expr(a.value)}, in: ${lit(a.in)} }`,
    );
  }
  return [
    `await sendApi(page, { ${fields.join(', ')} });`,
    ...s.save.map(
      (v) => `vars.${v.variable} = savedApiValue(page, ${lit(v.from)}, ${expr(v.path)});`,
    ),
  ];
}

/** Ask the token address for a token (OAuth 2) and keep it in a variable. */
function apiTokenCode(s: Extract<Step, { type: 'apiToken' }>): string[] {
  const form = [
    `grant_type=${s.grant === 'password' ? 'password' : 'client_credentials'}`,
    ...(s.grant === 'password'
      ? [`username=\${${expr(s.username)}}`, `password=\${${expr(s.password)}}`]
      : []),
    ...(s.scope.trim() ? [`scope=\${${expr(s.scope)}}`] : []),
  ];
  const body = `\`${form.join('\\n')}\``;
  return [
    `{`,
    `  const tokenAnswer = await sendApi(page, { method: 'POST', url: ${expr(s.tokenUrl)}, ${s.clientId ? `auth: { kind: 'basic', username: ${expr(s.clientId)}, password: ${expr(s.clientSecret)} }, ` : ''}body: { kind: 'form', content: ${body} } });`,
    `  vars.${s.name} = (JSON.parse(tokenAnswer.text) as { access_token: string }).access_token;`,
    `}`,
  ];
}
