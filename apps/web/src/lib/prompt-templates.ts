/**
 * Turns the Prompt templates form into the message people paste into Claude, Codex or Cowork.
 * Pure text in, text out: nothing is sent anywhere, and there is no field for a password.
 * The connector guide already tells the AI how to build tests, so the message only carries the choices.
 */
export type SignIn = 'saved' | 'own' | 'none';
export type TestData = 'none' | 'random' | 'table' | 'typed';
export type WhenDone = 'run' | 'create' | 'stable';
export type OnFail = 'fix' | 'tell';
export type Depth = 'basic' | 'standard' | 'thorough';

export type PromptCommon = {
  project: string;
  environment: string;
  /** Suite name, existing or new. Empty means no suite. */
  suite: string;
  signIn: SignIn;
  testData: TestData;
  /** Name of the data table, when testData is "table". */
  tableName: string;
  /** Values the user types (not secrets), when testData is "typed". */
  typedData: string;
  /** "" means the project's default. */
  browser: string;
  tags: string;
  whenDone: WhenDone;
  onFail: OnFail;
  askFirst: boolean;
  keepRealDataSafe: boolean;
  reusePages: boolean;
  cleanUp: boolean;
  notes: string;
};

export type OneTestForm = PromptCommon & {
  testName: string;
  page: string;
  kind: 'works' | 'wrong' | 'limits';
  checks: string[];
  alsoCheck: string;
};

export type SuiteForm = PromptCommon & {
  basedOn: 'feature' | 'page';
  subject: string;
  depth: Depth;
  ordered: boolean;
  maxTests: string;
};

export const CHECKS = [
  'pageOpens',
  'title',
  'textVisible',
  'success',
  'error',
  'address',
  'dataShown',
  'buttonState',
  'noError',
] as const;

export const CHECK_TEXT: Record<(typeof CHECKS)[number], string> = {
  pageOpens: 'the page opens',
  title: 'the page title is right',
  textVisible: 'the important texts are visible',
  success: 'a success message shows',
  error: 'an error message shows when it should',
  address: 'the web address changes to the right page',
  dataShown: 'the saved data shows up',
  buttonState: 'buttons are enabled or disabled when they should be',
  noError: 'no error shows on the page',
};

export const DEPTH_COUNT: Record<Depth, number> = { basic: 3, standard: 8, thorough: 15 };

const KIND_TEXT = {
  works: 'Test that it works with normal data.',
  wrong:
    'Test what happens with wrong input (empty, too long, bad format) and that the right error shows.',
  limits: 'Test the limits (smallest and largest allowed values, and just outside them).',
};

const DEPTH_TEXT: Record<Depth, string> = {
  basic: 'the normal paths only',
  standard: 'the normal paths and wrong input (empty fields, bad formats)',
  thorough: 'the normal paths, wrong input and the limits, and the main screens on a phone',
};

const sentence = (s: string) => {
  const x = s.trim();
  return x ? (/[.!?]$/.test(x) ? x : `${x}.`) : '';
};

/** Words that suggest a secret was typed into a free text box. Used to warn, never to send anything. */
export function looksLikeSecret(text: string): boolean {
  return (
    /\b(pass(word|wd)?|pwd|secret|token|api[-_ ]?key|bearer)\s*[:=]/i.test(text) ||
    /\b[A-Za-z0-9_-]{32,}\b/.test(text) ||
    /\b(sk|pk|ghp|xox[a-z])[-_][A-Za-z0-9_-]{16,}/.test(text)
  );
}

function commonParts(f: PromptCommon, one: boolean): string[] {
  const out: string[] = [];
  if (f.signIn === 'saved')
    out.push(
      `Start ${one ? 'the test' : 'every test'} already signed in (use the project's sign-in test, set it with set_project_sign_in if missing) and do not repeat the sign-in steps.`,
    );
  else if (f.signIn === 'own')
    out.push(
      `${one ? 'The test' : 'Each test'} signs in itself with the environment login, written as {{username}} and {{password}}.`,
    );
  else out.push(`${one ? 'The test does' : 'The tests do'} not need to sign in.`);
  if (f.testData === 'random')
    out.push(
      'Use random data ({{random.*}} or a generateValue step) for anything that must be new each run.',
    );
  if (f.testData === 'table' && f.tableName)
    out.push(`Take the test data from the saved data table "${f.tableName}".`);
  if (f.testData === 'typed' && f.typedData.trim())
    out.push(`Use these values (not secret): ${sentence(f.typedData)}`);
  if (f.browser) out.push(`Run on ${f.browser}.`);
  if (f.tags.trim())
    out.push(
      `Tag ${one ? 'it' : 'every test'} ${f.tags
        .split(',')
        .map((x) => `"${x.trim()}"`)
        .filter((x) => x !== '""')
        .join(', ')}.`,
    );
  if (f.reusePages)
    out.push('Reuse existing pages, step groups and data tables before making new ones.');
  if (f.keepRealDataSafe)
    out.push('Do not delete, pay for or send anything real; use test data only.');
  if (f.cleanUp) out.push('Where the site allows it, remove what the test created at the end.');
  if (f.notes.trim()) out.push(`Extra: ${sentence(f.notes)}`);
  if (f.askFirst) out.push('If anything is unclear, ask me up to 3 questions before you build.');
  return out;
}

function ending(f: PromptCommon, one: boolean): string[] {
  const out: string[] = [];
  const it = one ? 'it' : 'them';
  const what = one ? 'it' : 'the suite';
  if (f.whenDone === 'create')
    out.push(`Look at each page first, validate, create ${it} and tell me. Do not run ${what}.`);
  else if (f.whenDone === 'stable')
    out.push(
      `Look at each page first, validate, create ${it}, run ${what} 3 times and tell me in plain words whether ${one ? 'it is' : 'they are'} stable.`,
    );
  else
    out.push(
      `Look at each page first, validate, create ${it}, run ${what} and tell me the result in plain words.`,
    );
  if (f.whenDone !== 'create')
    out.push(
      f.onFail === 'fix'
        ? `If ${one ? 'it fails' : 'a test fails'}, tell me why, and change the test only if the test itself was wrong (say so if the app looks broken).`
        : `If ${one ? 'it fails' : 'a test fails'}, only tell me why; do not change the test.`,
    );
  out.push(
    'Never type passwords or keys into a test; use the environment login or a secret variable.',
  );
  return out;
}

const where = (f: PromptCommon) =>
  `In the project "${f.project || '…'}"${f.environment ? ` (environment ${f.environment})` : ''}`;

export function buildOneTestPrompt(f: OneTestForm): string {
  const parts: string[] = [];
  const name = f.testName.trim();
  parts.push(
    `Use FlowTest. ${where(f)} create one test${name ? ` called "${name}"` : ''}${f.suite.trim() ? ` in the suite "${f.suite.trim()}"` : ''}.`,
  );
  parts.push(`Page or feature: ${f.page.trim() || '…'}.`, KIND_TEXT[f.kind]);
  const checks = f.checks.map((c) => CHECK_TEXT[c as (typeof CHECKS)[number]]).filter(Boolean);
  if (f.alsoCheck.trim()) checks.push(f.alsoCheck.trim().replace(/[.!?]$/, ''));
  if (checks.length) parts.push(`Check that ${checks.join(', ')}.`);
  parts.push(...commonParts(f, true), ...ending(f, true));
  return parts.join(' ');
}

export function buildSuitePrompt(f: SuiteForm): string {
  const parts: string[] = [];
  const count = Number(f.maxTests) > 0 ? Number(f.maxTests) : DEPTH_COUNT[f.depth];
  const subject = f.subject.trim() || '…';
  parts.push(
    `Use FlowTest. ${where(f)} create ${f.suite.trim() ? `a suite "${f.suite.trim()}"` : 'a suite (choose a clear name for it)'} with about ${count} tests for the ${f.basedOn === 'page' ? `page${subject.includes(',') ? 's' : ''}` : 'feature'} ${subject}: ${DEPTH_TEXT[f.depth]}.`,
  );
  if (f.ordered)
    parts.push(
      'The tests build on each other, so make the suite ordered (update_suite with ordered true), put them in order and stop on the first failure.',
    );
  else parts.push('The tests are independent of each other.');
  parts.push(...commonParts(f, false), ...ending(f, false));
  return parts.join(' ');
}

export const emptyCommon = (): PromptCommon => ({
  project: '',
  environment: '',
  suite: '',
  signIn: 'saved',
  testData: 'random',
  tableName: '',
  typedData: '',
  browser: '',
  tags: '',
  whenDone: 'run',
  onFail: 'fix',
  askFirst: false,
  keepRealDataSafe: true,
  reusePages: true,
  cleanUp: false,
  notes: '',
});
