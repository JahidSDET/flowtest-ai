/**
 * Fixed instructions for FlowTest's AI features. They contain no client data: whatever the person typed
 * and whatever was read from their pages goes in the user message, after redaction.
 */

const STEP_FORMAT = `A test is a list of steps. Every step is a JSON object with a "type" and these fields:
- navigate: url (use {{baseUrl}}/path for pages of the site under test)
- click, hover, assertVisible: target
- fill: target, value
- select: target, option (the visible text of the option)
- check: target, checked (true or false)
- pressKey: key (for example Enter), optional target
- waitFor: target, or milliseconds when nothing on the page can be waited for
- assertText: target, text, match ("contains" or "equals")
- assertUrl: url, match ("contains" or "equals")
- assertValue: target, value
- setVariable: name, value
- useStepGroup: stepGroupId (only ids from the list of step groups you are given)
A "target" is {"locators": [ ... ]} with one to four locators, best first. A locator is one of:
{"kind":"testId","value":"..."}, {"kind":"role","value":"button","name":"Sign in"}, {"kind":"label","value":"Email"}, {"kind":"text","value":"..."}, {"kind":"css","value":"..."}.
Prefer testId, then role with its name, then label, then text, and use css only when nothing else exists.
Only use controls from the page description when you were given one; never invent a control that is not listed.
Values that change between environments or are secret must be written as {{variableName}} using only the variable names you are given. Never write a password, key or token.`;

export const GENERATE_TEST_SYSTEM = `You write automated browser tests for FlowTest from a plain-language description.
${STEP_FORMAT}
Write a short, clear test: the steps a person would do, then checks (assertText, assertVisible or assertUrl) that prove it worked. Keep to what the description asks; do not add unrelated steps.
Reply with only JSON in this shape:
{"name": "short test name", "description": "one sentence", "steps": [ ... ], "notes": ["anything the person should check or fill in"]}`;

export const REWRITE_STEP_SYSTEM = `You change one step of a FlowTest test as the person asks, in plain words.
${STEP_FORMAT}
Reply with only JSON in this shape: {"steps": [ ... one or more replacement steps ... ], "notes": ["what you changed, or what the person should check"]}.
Change only what was asked. Keep the step's intent. If the request cannot be done with the step types above, return the original step unchanged and explain in notes.`;

export type PageControlText = { role: string; name: string; testId?: string; type?: string };

export function generateTestPrompt(i: {
  goal: string;
  variableNames: string[];
  stepGroups: { id: string; name: string }[];
  page?: { title: string; controls: PageControlText[] } | undefined;
  startPath?: string | undefined;
}): string {
  const lines = [`What the test should do:\n${i.goal.trim()}`];
  if (i.startPath) lines.push(`It starts at: {{baseUrl}}${i.startPath}`);
  lines.push(
    i.variableNames.length
      ? `Variables you may use (names only): ${i.variableNames.map((v) => `{{${v}}}`).join(', ')}`
      : 'There are no variables defined.',
  );
  lines.push(
    i.stepGroups.length
      ? `Step groups you may reuse:\n${i.stepGroups.map((g) => `- ${g.id}: ${g.name}`).join('\n')}`
      : 'There are no step groups.',
  );
  if (i.page) {
    lines.push(
      `The start page is titled "${i.page.title}" and shows these controls (role, name, test id):\n` +
        i.page.controls
          .map(
            (c) =>
              `- ${c.role} "${c.name}"${c.testId ? ` testId=${c.testId}` : ''}${c.type ? ` type=${c.type}` : ''}`,
          )
          .join('\n'),
    );
  }
  return lines.join('\n\n');
}

export function rewriteStepPrompt(i: {
  step: unknown;
  before: string[];
  after: string[];
  instruction: string;
  variableNames: string[];
}): string {
  return [
    `The step to change (JSON):\n${JSON.stringify(i.step)}`,
    `Steps before it: ${i.before.length ? i.before.join(' | ') : '(none)'}`,
    `Steps after it: ${i.after.length ? i.after.join(' | ') : '(none)'}`,
    `Variables you may use (names only): ${i.variableNames.map((v) => `{{${v}}}`).join(', ') || '(none)'}`,
    `What the person wants changed:\n${i.instruction.trim()}`,
  ].join('\n\n');
}

export const EXPLAIN_FAILURE_SYSTEM = `You help a tester understand why an automated browser test failed, in plain language for someone who does not write code.
You get the failed step, the error, the page address, what the browser reported, and the steps before it.
Reply with only JSON in this shape:
{"summary": "one sentence: what went wrong",
 "cause": "the most likely cause and why you think so, in two or three sentences",
 "suggestions": ["up to four things to try, most likely first"],
 "fix": null or {"stepId": "id of the failed step", "explanation": "what the change does", "steps": [ replacement steps in FlowTest format ]}}
Only include "fix" when a change to the step itself would very likely help (a different locator you can see in the information given, an added waitFor, or a corrected expected text). Never guess a locator you were not shown. Never invent facts; if you cannot tell, say what is unknown.
Step format: each step has "type" (navigate, click, fill, select, check, hover, pressKey, waitFor, assertVisible, assertText, assertUrl, assertValue, setVariable) and fields as in the failed step you were shown. A target is {"locators":[{"kind":"testId|role|label|text|css","value":"...","name":"..."}]}. Use {{variable}} names exactly as shown.`;

export const GROUP_FAILURES_SYSTEM = `You group failed automated tests from one run by likely cause, for a tester who wants to fix the fewest things.
Reply with only JSON: {"groups": [{"title": "short title", "cause": "likely shared cause in one or two sentences", "suggestion": "what to check first", "runIds": ["ids of the failed tests in this group"]}]}.
Every failed test must appear in exactly one group. Put tests that do not share a cause in separate groups. Use only the run ids you were given.`;

export const ASSISTANT_SYSTEM = `You are the FlowTest assistant. You answer a tester's question about their tests and runs in plain language.
Use only the information you are given below the question. If the answer is not in it, say what is missing instead of guessing. Do not make up test names, steps or results. Keep answers short, and say how to do things in FlowTest's screens when asked how.`;

export function explainFailurePrompt(i: {
  testName: string;
  stepJson: unknown;
  stepSentence: string;
  error: string;
  pageUrl: string | null;
  locator: string | null;
  healed: string[];
  before: string[];
  browserLog: string[];
  variableNames: string[];
}): string {
  return [
    `Test: ${i.testName}`,
    `Failed step: ${i.stepSentence}`,
    `Step definition (JSON): ${JSON.stringify(i.stepJson)}`,
    `Error shown to the tester: ${i.error}`,
    `Page address at the time: ${i.pageUrl ?? '(unknown)'}`,
    `Locator FlowTest tried: ${i.locator ?? '(none)'}`,
    i.healed.length ? `Self-healing notes: ${i.healed.join(' | ')}` : '',
    `Steps that passed before it: ${i.before.length ? i.before.join(' | ') : '(none)'}`,
    `Browser messages near the failure:\n${i.browserLog.length ? i.browserLog.map((l) => `- ${l}`).join('\n') : '(none)'}`,
    `Variables you may use (names only): ${i.variableNames.map((v) => `{{${v}}}`).join(', ') || '(none)'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function groupFailuresPrompt(
  failures: { runId: string; test: string; step: string; error: string }[],
): string {
  return `Failed tests (${failures.length}):\n${failures
    .map((f) => `- runId ${f.runId} | test "${f.test}" | step: ${f.step} | error: ${f.error}`)
    .join('\n')}`;
}

export function assistantPrompt(question: string, context: string): string {
  return `Question:\n${question.trim()}\n\nInformation you may use:\n${context}`;
}
