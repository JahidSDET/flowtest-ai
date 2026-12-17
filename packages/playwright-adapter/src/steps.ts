import { describeStep, type Locator, type Step, type Target } from '@flowtest/test-format';
import { comment, expr, lit } from './text.js';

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

export interface StepContext {
  /** Function name for each step group id. */
  groupFn: (id: string) => string | undefined;
  groupName: (id: string) => string | undefined;
}

/** Playwright code for one step, preceded by its plain-language sentence. */
export function stepCode(step: Step, ctx: StepContext): string[] {
  const sentence = comment(describeStep(step, { stepGroup: ctx.groupName }));
  return [`// ${sentence}`, ...body(step, ctx)];
}

function body(s: Step, ctx: StepContext): string[] {
  switch (s.type) {
    case 'navigate':
      return [`await page.goto(${expr(s.url)});`];
    case 'click':
      return [`await ${locatorCode(s.target)}.click();`];
    case 'fill':
      return [`await ${locatorCode(s.target)}.fill(${expr(s.value)});`];
    case 'select':
      return [`await ${locatorCode(s.target)}.selectOption({ label: ${expr(s.option)} });`];
    case 'check':
      return [`await ${locatorCode(s.target)}.setChecked(${String(s.checked)});`];
    case 'hover':
      return [`await ${locatorCode(s.target)}.hover();`];
    case 'pressKey':
      return [
        s.target
          ? `await ${locatorCode(s.target)}.press(${lit(s.key)});`
          : `await page.keyboard.press(${lit(s.key)});`,
      ];
    case 'waitFor':
      return [
        s.target
          ? `await ${locatorCode(s.target)}.waitFor();`
          : `await page.waitForTimeout(${String(s.milliseconds ?? 1000)});`,
      ];
    case 'assertVisible':
      return [`await expect(${locatorCode(s.target)}).toBeVisible();`];
    case 'assertText':
      return [
        s.match === 'equals'
          ? `await expect(${locatorCode(s.target)}).toHaveText(${expr(s.text)});`
          : `await expect(${locatorCode(s.target)}).toContainText(${expr(s.text)});`,
      ];
    case 'assertUrl':
      return [
        s.match === 'equals'
          ? `await expect(page).toHaveURL(${expr(s.url)});`
          : `await expect(page).toHaveURL(containing(${expr(s.url)}));`,
      ];
    case 'assertValue':
      return [`await expect(${locatorCode(s.target)}).toHaveValue(${expr(s.value)});`];
    case 'useStepGroup': {
      const fn = ctx.groupFn(s.stepGroupId);
      return fn ? [`await ${fn}(page, vars);`] : [`// Test group not found: ${s.stepGroupId}`];
    }
    case 'setVariable':
      return [`vars.${s.name} = ${expr(s.value)};`];
    case 'apiRequest':
      return apiRequestCode(s);
    case 'apiAssert':
      return [
        `await checkApi(page, { check: ${lit(s.check)}, path: ${expr(s.path)}, compare: ${lit(s.compare)}, expected: ${expr(s.expected)} });`,
      ];
  }
}

const pairs = (list: { name: string; value: string }[]) =>
  `{ ${list.map((p) => `${lit(p.name)}: ${expr(p.value)}`).join(', ')} }`;

function apiRequestCode(s: Extract<Step, { type: 'apiRequest' }>): string[] {
  const fields = [`method: ${lit(s.method)}`, `url: ${expr(s.url)}`];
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
