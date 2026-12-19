import { z } from 'zod';

/**
 * Custom steps and checks: small pieces of code a project owner or admin writes once, and every test
 * in the project can then use from "Add a step" (steps) or "Kind of check" (checks).
 *
 * The code never runs on the server or in the browser of a person. It runs only in the worker, in a
 * locked-down sandbox that gets the page and the step's inputs and nothing else (see the playwright-adapter).
 */
export const CUSTOM_KINDS = ['step', 'check'] as const;
export type CustomKind = (typeof CUSTOM_KINDS)[number];

export const MAX_CUSTOM_CODE = 8000;
export const MAX_CUSTOM_INPUTS = 10;
/** Longest time one custom step may run before the sandbox is stopped. */
export const CUSTOM_TIMEOUT_MS = 30_000;

const identifier = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]{0,39}$/,
    'Use letters, numbers and underscores; start with a letter.',
  );

/** One value a custom step asks for, for example "selector" or "expected". */
export const CustomInputSchema = z.object({
  name: identifier,
  label: z.string().trim().min(1, 'Give the input a label.').max(80),
  /** Used when a test leaves the input empty. */
  defaultValue: z.string().max(500).optional(),
});
export type CustomInput = z.output<typeof CustomInputSchema>;

export const CustomInputsSchema = z
  .array(CustomInputSchema)
  .max(MAX_CUSTOM_INPUTS, `Use at most ${String(MAX_CUSTOM_INPUTS)} inputs.`)
  .refine((l) => new Set(l.map((i) => i.name)).size === l.length, {
    message: 'Every input needs its own name.',
  });

/** The sandbox gives the code these names and nothing else. */
export const CUSTOM_GLOBALS = [
  'page',
  'inputs',
  'assert',
  'fail',
  'expect',
  'log',
  'sleep',
  'setVariable',
] as const;

export const CUSTOM_STEP_TEMPLATE = `// A custom step. Write only the part inside the function.
// You can use: page, inputs, assert(), fail(), expect(), log(), sleep(), setVariable().
// Throw an error (or call fail("what went wrong")) when the step should fail.
// Example: click a button on the page. Change it to what your step should do.
await page.getByRole('button', { name: 'Apply' }).click();
log('Clicked Apply');
// Need a value? Add an input below, then read it here with inputs.yourName.
`;

export const CUSTOM_CHECK_TEMPLATE = `// A custom check. Write only the part inside the function.
// You can use: page, inputs, assert(), fail(), expect(), log(), sleep(), setVariable().
// The check passes unless it throws an error, calls fail(), or returns false.
const text = await page.locator(inputs.selector).innerText();
expect(text).toContain(inputs.expected);
`;

export const DEFAULT_STEP_INPUTS: CustomInput[] = [];
export const DEFAULT_CHECK_INPUTS: CustomInput[] = [
  { name: 'selector', label: 'CSS selector of the element' },
  { name: 'expected', label: 'Text it should contain' },
];

export interface CodeProblem {
  /** 1-based line in the code the person wrote, when known. */
  line?: number;
  message: string;
}

/** Names the sandbox never offers. Code that mentions one is refused before it is saved. */
const BANNED: Record<string, string> = {
  require: 'Files and modules cannot be loaded.',
  import: 'Files and modules cannot be loaded.',
  export: 'Custom code is only the body of a function, so it cannot export anything.',
  process: 'The server and its settings are not available.',
  global: 'The server is not available.',
  globalThis: 'The global scope is not available.',
  window: 'Use the page object instead.',
  document: 'Use the page object instead: page.locator(...).',
  eval: 'Running text as code is not allowed.',
  Function: 'Running text as code is not allowed.',
  constructor: 'This could be used to break out of the sandbox.',
  prototype: 'This could be used to break out of the sandbox.',
  __proto__: 'This could be used to break out of the sandbox.',
  __defineGetter__: 'This could be used to break out of the sandbox.',
  __defineSetter__: 'This could be used to break out of the sandbox.',
  Reflect: 'This could be used to break out of the sandbox.',
  Proxy: 'This could be used to break out of the sandbox.',
  WebAssembly: 'WebAssembly is not available.',
  Atomics: 'Not available.',
  SharedArrayBuffer: 'Not available.',
  Buffer: 'Not available.',
  fetch: 'Network calls are not available. Use an API step for requests.',
  XMLHttpRequest: 'Network calls are not available. Use an API step for requests.',
  WebSocket: 'Network calls are not available.',
  child_process: 'Starting programs is not allowed.',
  fs: 'Files cannot be read or written.',
  setTimeout: 'Use await sleep(milliseconds) to wait.',
  setInterval: 'Use await sleep(milliseconds) to wait.',
  setImmediate: 'Use await sleep(milliseconds) to wait.',
  queueMicrotask: 'Not available.',
  arguments: 'Not available.',
  with: 'The with statement is not allowed.',
};

/** Blanks out comments and string contents, remembering the strings, so the scan sees only real code. */
function stripLiterals(code: string): { code: string; strings: { text: string; line: number }[] } {
  let out = '';
  const strings: { text: string; line: number }[] = [];
  let line = 1;
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i]!;
    const d = code[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') {
          line++;
          out += '\n';
        }
        i++;
      }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      const startLine = line;
      let text = '';
      out += ' ';
      i++;
      while (i < n && code[i] !== quote) {
        if (code[i] === '\\') {
          text += code[i + 1] ?? '';
          i += 2;
          continue;
        }
        if (quote === '`' && code[i] === '$' && code[i + 1] === '{') {
          // Code inside ${...} is real code: keep it for the scan.
          let depth = 1;
          i += 2;
          out += ' ';
          while (i < n && depth > 0) {
            if (code[i] === '{') depth++;
            if (code[i] === '}') depth--;
            if (depth > 0) out += code[i];
            if (code[i] === '\n') line++;
            i++;
          }
          continue;
        }
        if (code[i] === '\n') {
          line++;
          out += '\n';
        }
        text += code[i];
        i++;
      }
      i++;
      strings.push({ text, line: startLine });
      continue;
    }
    if (c === '\n') line++;
    out += c;
    i++;
  }
  return { code: out, strings };
}

/** Looks for names the sandbox does not offer. Pure text work, so the editor can run it as people type. */
export function scanCustomCode(code: string): CodeProblem[] {
  const problems: CodeProblem[] = [];
  const { code: plain, strings } = stripLiterals(code);
  const lines = plain.split('\n');
  const seen = new Set<string>();
  lines.forEach((text, idx) => {
    for (const m of text.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) {
      const word = m[0];
      if (!Object.hasOwn(BANNED, word)) continue;
      // A property called like a banned name (page.fs) is harmless unless it is one that breaks out.
      const before = text.slice(0, m.index).trimEnd();
      const isProperty = before.endsWith('.');
      if (isProperty && !['constructor', 'prototype', '__proto__'].includes(word)) continue;
      const key = `${String(idx)}:${word}`;
      if (seen.has(key)) continue;
      seen.add(key);
      problems.push({
        line: idx + 1,
        message: `"${word}" is not allowed in custom code. ${BANNED[word]!}`,
      });
    }
  });
  for (const s of strings) {
    const word = s.text.trim();
    if (['constructor', 'prototype', '__proto__'].includes(word))
      problems.push({
        line: s.line,
        message: `"${word}" is not allowed in custom code. This could be used to break out of the sandbox.`,
      });
  }
  if (code.length > MAX_CUSTOM_CODE)
    problems.push({
      message: `The code is longer than ${String(MAX_CUSTOM_CODE)} characters. Split it into two steps.`,
    });
  if (!code.trim()) problems.push({ message: 'Write the code for this step.' });
  return problems.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
}

/** A step's inputs with the definition's defaults filled in. Values may still hold {{variables}}. */
export function withInputDefaults(
  defs: readonly CustomInput[],
  given: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of defs) out[d.name] = given[d.name] ?? d.defaultValue ?? '';
  return out;
}
