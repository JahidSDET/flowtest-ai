import { describeStep, type Locator, type Step, type Target } from '@flowtest/test-format';
import { comment, expr, lit } from './text.js';

/** The exporter picks the most stable locator; the recorder already ranks them, this keeps hand-edited tests in order too. */
const RANK = ['testId', 'role', 'label', 'text', 'css'] as const;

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

export function locatorCode(t: Target): string {
  const l = bestLocator(t);
  switch (l.kind) {
    case 'testId':
      return `page.getByTestId(${expr(l.value)})`;
    case 'role':
      return l.name
        ? `page.getByRole(${lit(l.value)} as Role, { name: ${expr(l.name)} })`
        : `page.getByRole(${lit(l.value)} as Role)`;
    case 'label':
      return `page.getByLabel(${expr(l.value)})`;
    case 'text':
      return `page.getByText(${expr(l.value)})`;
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
      return fn ? [`await ${fn}(page, vars);`] : [`// Step group not found: ${s.stepGroupId}`];
    }
    case 'setVariable':
      return [`vars.${s.name} = ${expr(s.value)};`];
  }
}
