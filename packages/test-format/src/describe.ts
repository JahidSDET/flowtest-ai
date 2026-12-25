import { describeExtract } from './extract.js';
import { DEFAULT_EMAIL_DOMAIN, GENERATE_KIND_LABELS } from './random.js';
import type { Condition, Step, Target } from './schema.js';

/** The tuning of a generateValue step in words, for example " from 1 to 100". */
function describeRandom(s: Extract<Step, { type: 'generateValue' }>): string {
  if (s.kind === 'number' && s.min !== undefined && s.max !== undefined)
    return ` from ${String(s.min)} to ${String(s.max)}`;
  if ((s.kind === 'password' || s.kind === 'text') && s.length !== undefined)
    return ` of ${String(s.length)} characters`;
  if (s.kind === 'email' && s.domain && s.domain !== DEFAULT_EMAIL_DOMAIN) return ` at ${s.domain}`;
  if (s.kind === 'date' && s.daysFrom !== undefined && s.daysTo !== undefined)
    return ` between ${String(s.daysFrom)} and ${String(s.daysTo)} days from today`;
  return '';
}

/** The plain-language name of an element, for sentences like "Click the Sign in button". */
export function describeTarget(t: Target | undefined): string {
  if (!t) return 'the page';
  if (t.description) return t.description;
  const l = t.locators[0]!;
  switch (l.kind) {
    case 'role':
      return l.name ? `the "${l.name}" ${l.value}` : `the ${l.value}`;
    case 'label':
      return `the "${l.value}" field`;
    case 'placeholder':
      return `the field with placeholder "${l.value}"`;
    case 'altText':
      return `the image "${l.value}"`;
    case 'title':
      return `the element titled "${l.value}"`;
    case 'text':
      return `"${l.value}"`;
    case 'testId':
      return `the element "${l.value}"`;
    case 'css':
      return `the element ${l.value}`;
  }
}

function describeApiCheck(s: Extract<Step, { type: 'apiAssert' }>): string {
  const what =
    s.check === 'status'
      ? 'the response status'
      : s.check === 'header'
        ? `the response header "${s.path}"`
        : s.check === 'jsonPath'
          ? `${s.path || 'the response body'} in the response`
          : 'the response time';
  switch (s.compare) {
    case 'exists':
      return `Check that ${what} exists`;
    case 'contains':
      return `Check that ${what} contains "${s.expected}"`;
    case 'lessThan':
      return `Check that ${what} is under ${s.expected}${s.check === 'responseTime' ? ' ms' : ''}`;
    case 'greaterThan':
      return `Check that ${what} is over ${s.expected}${s.check === 'responseTime' ? ' ms' : ''}`;
    case 'notExists':
      return `Check that ${what} is not there`;
    case 'notEquals':
      return `Check that ${what} is not "${s.expected}"`;
    case 'matches':
      return `Check that ${what} matches the pattern ${s.expected}`;
    case 'lengthEquals':
      return `Check that ${what} has ${s.expected} items`;
    case 'oneOf':
      return `Check that ${what} is one of ${s.expected}`;
    case 'jsonSchema':
      return `Check that ${what} fits the JSON Schema`;
    case 'inRange':
      return `Check that ${what} is in the range ${s.expected}`;
    case 'isType':
      return `Check that ${what} is a ${s.expected}`;
    case 'lengthAtLeast':
      return `Check that ${what} has at least ${s.expected} items`;
    case 'lengthAtMost':
      return `Check that ${what} has at most ${s.expected} items`;
    case 'everyHas':
      return `Check that every item in ${what} has "${s.expected}"`;
    case 'equals':
      return `Check that ${what} is "${s.expected}"`;
  }
}

/** One plain-language sentence per step. Variables like {{password}} are shown as written. */
export function describeStep(
  s: Step,
  names?: { stepGroup?: (id: string) => string | undefined },
): string {
  if (s.note) return s.note;
  switch (s.type) {
    case 'navigate':
      return `Go to ${s.url}`;
    case 'click':
      return `Click ${describeTarget(s.target)}`;
    case 'fill':
      return `Type "${s.value}" into ${describeTarget(s.target)}`;
    case 'select':
      return `Choose "${s.option}" in ${describeTarget(s.target)}`;
    case 'check':
      return `${s.checked ? 'Tick' : 'Untick'} ${describeTarget(s.target)}`;
    case 'hover':
      return `Hover over ${describeTarget(s.target)}`;
    case 'dragDrop':
      return `Drag ${describeTarget(s.target)} onto ${describeTarget(s.to)}`;
    case 'switchTab':
      return s.urlContains
        ? `Switch to the tab whose address contains "${s.urlContains}"`
        : s.which === 'first'
          ? 'Switch back to the first tab'
          : 'Switch to the newest tab or window';
    case 'closeTab':
      return 'Close this tab and go back to the one before';
    case 'doubleTap':
      return `Double tap ${describeTarget(s.target)}`;
    case 'longPress':
      return `Press and hold ${describeTarget(s.target)} for ${String(s.milliseconds / 1000)} seconds`;
    case 'swipe':
      return `Swipe ${s.direction} on ${s.target ? describeTarget(s.target) : 'the page'}${s.distance === 'normal' ? '' : ` (${s.distance})`}`;
    case 'rotate':
      return `Turn the phone to ${s.orientation}`;
    case 'uploadFile':
      return `Attach the file ${s.file.name} to ${describeTarget(s.target)}`;
    case 'downloadFile': {
      const rules = [
        s.fileName
          ? `a name that ${s.fileNameMatch === 'equals' ? 'is' : 'contains'} "${s.fileName}"`
          : '',
        s.extension ? `the type .${s.extension}` : '',
        s.minBytes !== undefined ? `at least ${String(s.minBytes)} bytes` : '',
        s.maxBytes !== undefined ? `at most ${String(s.maxBytes)} bytes` : '',
      ].filter(Boolean);
      return `Click ${describeTarget(s.target)} and check the downloaded file${rules.length ? ` has ${rules.join(', ')}` : ''}${s.saveName ? `; save its name as {{${s.saveName}}}` : ''}`;
    }
    case 'pressKey':
      return s.target ? `Press ${s.key} in ${describeTarget(s.target)}` : `Press ${s.key}`;
    case 'waitFor':
      return s.target
        ? `Wait until ${describeTarget(s.target)} appears`
        : `Wait ${((s.milliseconds ?? 1000) / 1000).toString()} seconds`;
    case 'assertVisible':
      return `Check that ${describeTarget(s.target)} is visible`;
    case 'assertText':
      return `Check that ${describeTarget(s.target)} ${s.match === 'equals' ? 'says' : 'contains'} "${s.text}"`;
    case 'assertUrl':
      return `Check that the address ${s.match === 'equals' ? 'is' : 'contains'} ${s.url}`;
    case 'assertTitle':
      return `Check that the page title ${s.match === 'equals' ? 'is' : 'contains'} "${s.text}"`;
    case 'assertValue':
      return `Check that ${describeTarget(s.target)} has the value "${s.value}"`;
    case 'assertHidden':
      return `Check that ${describeTarget(s.target)} is not visible`;
    case 'assertCount':
      return `Check that ${s.compare === 'equals' ? 'there are' : s.compare === 'atLeast' ? 'there are at least' : 'there are at most'} ${String(s.count)} of ${describeTarget(s.target)}`;
    case 'assertDisabled':
      return `Check that ${describeTarget(s.target)} is ${s.state}`;
    case 'useStepGroup': {
      const name = names?.stepGroup?.(s.stepGroupId);
      return name ? `Run the test step group "${name}"` : 'Run a reusable test step group';
    }
    case 'setVariable':
      return `Set {{${s.name}}} to "${s.value}"`;
    case 'generateValue':
      return `Make a random ${GENERATE_KIND_LABELS[s.kind]}${describeRandom(s)} and save it as {{${s.name}}}`;
    case 'addNote':
      return `Note for the report: ${s.text}`;
    case 'extractText':
      return `Take ${describeExtract(s.keep)} from ${s.source} and save it as {{${s.name}}}${s.saveGlobal ? ' for every test' : ''}`;
    case 'saveValue':
      return `Save ${s.keep ? `${describeExtract(s.keep)} of the ${s.source === 'value' ? 'value' : 'text'} of` : `the ${s.source === 'value' ? 'value' : 'text'} of`} ${describeTarget(s.target)} as {{${s.name}}}${s.saveGlobal ? ' for every test' : ''}`;
    case 'apiToken':
      return `Get a token from ${s.tokenUrl} (${s.grant === 'password' ? 'password' : 'client credentials'}) and save it as {{${s.name}}}`;
    case 'apiRequest':
      return `Send ${s.method} ${s.url}`;
    case 'apiAssert':
      return describeApiCheck(s);
    case 'callApiTest':
      return s.testName ? `Run the API test "${s.testName}" first` : 'Run an API test first';
    case 'custom':
      return s.kind === 'check' ? `Custom check: ${s.name}` : `Custom step: ${s.name}`;
    case 'if':
      return `If ${describeCondition(s.condition)}`;
    case 'else':
      return 'Otherwise';
    case 'repeat':
      return s.until
        ? `Repeat until ${describeTarget(s.until)} is visible (at most ${String(s.times)} times)`
        : `Repeat ${String(s.times)} times`;
    case 'end':
      return 'End of block';
  }
}

export function describeCondition(c: Condition): string {
  switch (c.kind) {
    case 'visible':
      return `${describeTarget(c.target)} is visible`;
    case 'notVisible':
      return `${describeTarget(c.target)} is not visible`;
    case 'textContains':
      return `${describeTarget(c.target)} contains "${c.text}"`;
    case 'urlContains':
      return `the address contains ${c.text}`;
    case 'variableEquals':
      return `{{${c.name ?? ''}}} is "${c.text}"`;
  }
}

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Every {{variable}} a definition refers to, so the editor can warn about missing ones. */
export function variablesUsed(steps: Step[]): string[] {
  const found = new Set<string>();
  for (const s of steps) {
    for (const m of JSON.stringify(s).matchAll(VAR)) found.add(m[1]!);
  }
  return [...found].sort();
}

/** Ids of the step groups a list of steps uses, in order, without repeats. */
export function stepGroupsUsed(steps: Step[]): string[] {
  const ids: string[] = [];
  for (const s of steps) {
    if (s.type === 'useStepGroup' && s.stepGroupId && !ids.includes(s.stepGroupId))
      ids.push(s.stepGroupId);
  }
  return ids;
}

/** The custom steps and checks a list of steps uses, once each, as `id@version`. */
export function customsUsed(steps: Step[]): { itemId: string; version: number }[] {
  const seen = new Set<string>();
  const out: { itemId: string; version: number }[] = [];
  for (const s of steps) {
    if (s.type !== 'custom') continue;
    const key = `${s.itemId}@${String(s.version)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ itemId: s.itemId, version: s.version });
  }
  return out;
}

/** What a test exercises: pages in a browser (UI), HTTP requests (API), or both. */
export const TEST_KINDS = ['UI', 'API', 'UI_API'] as const;
export type TestKind = (typeof TEST_KINDS)[number];

/**
 * Works out the type of a test from its steps. `groupSteps` returns the steps of a step group so
 * groups count too. Steps that only set a variable belong to neither kind. A test with no
 * browser or API step at all counts as UI.
 */
/** Steps that are neither browser nor API work. */
const NEUTRAL = new Set([
  'setVariable',
  'generateValue',
  'addNote',
  'extractText',
  'if',
  'else',
  'end',
  'repeat',
]);

export function testKind(
  steps: Step[],
  groupSteps: (id: string) => Step[] | undefined = () => undefined,
  seen: Set<string> = new Set(),
): TestKind {
  let ui = false;
  let api = false;
  for (const s of steps) {
    if (
      s.type === 'apiToken' ||
      s.type === 'apiRequest' ||
      s.type === 'apiAssert' ||
      s.type === 'callApiTest'
    )
      api = true;
    else if (s.type === 'useStepGroup') {
      if (seen.has(s.stepGroupId)) continue;
      seen.add(s.stepGroupId);
      const inner = testKind(groupSteps(s.stepGroupId) ?? [], groupSteps, seen);
      if (inner === 'UI_API') ui = api = true;
      else if (inner === 'API') api = true;
      else ui = true;
    } else if (!NEUTRAL.has(s.type)) ui = true;
  }
  return ui && api ? 'UI_API' : api ? 'API' : 'UI';
}
