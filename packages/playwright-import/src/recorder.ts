import {
  MAX_BLOCK_DEPTH,
  StepSchema,
  randomStepProblems,
  type RandomOptions,
  type GenerateKind,
  type Step,
  type StepInput,
} from '@flowtest/test-format';
import { TooLong, fail, type V } from './values.js';

/** One line of the file that did not come over as written. */
export interface ImportIssue {
  /** missing: there is no step for it. changed: there is one, but it is not exactly the same. */
  level: 'missing' | 'changed';
  file: string;
  line: number;
  code: string;
  reason: string;
}

type Draft = StepInput extends infer S ? (S extends { id: string } ? Omit<S, 'id'> : never) : never;
/** A step kept only when something later uses its value. */
type Entry = { step: Step; needed?: boolean };

const MAX_STEPS = 900;
const RESERVED = ['baseUrl', 'username', 'password', 'timestamp', 'random'];

export const safeName = (raw: string, fallback: string) => {
  const s = raw.replace(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z_]+/, '');
  return (s || fallback).slice(0, 60);
};
/** Text shown to people must not be read as a {{variable}}. */
export const inert = (s: string) => s.replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }');

/** Collects the steps and remarks of one test while its code is read. */
export class Recorder {
  readonly entries: Entry[] = [];
  readonly issues: ImportIssue[] = [];
  readonly extraTags: string[] = [];
  skipped = false;
  /** The download waited for, until the click that starts it. */
  download?: Extract<V, { t: 'download' }>;
  /** The last API request, which is what API checks look at. */
  lastRequest?: Step;
  private readonly names = new Set<string>(RESERVED);
  private next = 1;
  private depth = 0;

  constructor(taken: Iterable<string>) {
    for (const n of taken) this.names.add(n);
  }

  add(draft: Draft, needed = true): Step {
    if (this.entries.length >= MAX_STEPS)
      throw new TooLong('It makes more than 900 steps. Split it into smaller tests.');
    const parsed = StepSchema.safeParse({ ...draft, id: `p${String(this.next)}` });
    if (!parsed.success)
      fail(parsed.error.issues[0]?.message ?? 'A FlowTest step cannot hold this value.');
    const wrong = randomStepProblems(parsed.data);
    if (wrong) fail(wrong);
    this.next++;
    this.entries.push({ step: parsed.data, needed });
    return parsed.data;
  }
  open(draft: Draft): void {
    if (this.depth >= MAX_BLOCK_DEPTH) fail('Blocks inside blocks go only 3 levels deep.');
    this.add(draft);
    this.depth++;
  }
  close(): void {
    this.add({ type: 'end' });
    this.depth--;
  }

  need(name: string): void {
    for (const e of this.entries)
      if (
        (e.step.type === 'saveValue' || e.step.type === 'downloadFile') &&
        nameOf(e.step) === name
      )
        e.needed = true;
  }
  freeName(hint: string): string {
    const base = safeName(hint, 'value');
    let name = base;
    for (let n = 2; this.names.has(name); n++) name = `${base}_${String(n)}`;
    this.names.add(name);
    return name;
  }

  issue(i: ImportIssue): void {
    const same = (x: ImportIssue) =>
      x.file === i.file && x.line === i.line && x.reason === i.reason && x.level === i.level;
    if (!this.issues.some(same)) this.issues.push(i);
    if (i.level !== 'missing') return;
    // The gap is marked inside the test too, at the place where the step belongs.
    const text = `Not imported (line ${String(i.line)}): ${i.code}. ${i.reason}`;
    this.add({ type: 'addNote', text: inert(text).slice(0, 1000) });
  }

  /** Steps in order, without saved values nothing uses, and with fresh values made first. */
  finish(gens: ReadonlyMap<string, GenSpec>): Step[] {
    const steps = this.entries.filter((e) => e.needed).map((e) => e.step);
    const json = JSON.stringify(steps);
    const made: Step[] = [...gens]
      .filter(([name]) => json.includes(`{{${name}}}`))
      .map(([name, g], i) =>
        StepSchema.parse({ id: `g${String(i + 1)}`, type: 'generateValue', name, ...g }),
      );
    return [...made, ...steps];
  }
}
export type GenSpec = { kind: GenerateKind } & RandomOptions;

const nameOf = (s: Step) =>
  s.type === 'saveValue' ? s.name : s.type === 'downloadFile' ? s.saveName : undefined;
