import { z } from 'zod';

/**
 * Random test data. A "Generate a value" step makes one named value that later steps (and later
 * tests of the same suite run) use as {{name}}. A token such as {{random.email}} makes a value on
 * the spot, in any text box. This file holds only the shared names and rules; the generator
 * itself lives in the Playwright adapter.
 */

export const GENERATE_KINDS = [
  'username',
  'email',
  'password',
  'firstName',
  'lastName',
  'fullName',
  'phone',
  'address',
  'company',
  'uuid',
  'number',
  'date',
  'timestamp',
  'text',
] as const;
export type GenerateKind = (typeof GENERATE_KINDS)[number];

/** Plain-language names, in the order the step editor lists them. */
export const GENERATE_KIND_LABELS: Record<GenerateKind, string> = {
  username: 'username',
  email: 'email address',
  password: 'password',
  firstName: 'first name',
  lastName: 'last name',
  fullName: 'full name',
  phone: 'phone number',
  address: 'street address',
  company: 'company name',
  uuid: 'unique id (UUID)',
  number: 'number in a range',
  date: 'date',
  timestamp: 'timestamp',
  text: 'random text',
};

export const DEFAULT_EMAIL_DOMAIN = 'example.test';
export const DEFAULT_PASSWORD_LENGTH = 12;
export const DEFAULT_TEXT_LENGTH = 10;
export const DEFAULT_NUMBER_MIN = 1;
export const DEFAULT_NUMBER_MAX = 100_000;
/** Dates fall within this many days before or after today unless the step says otherwise. */
export const DEFAULT_DATE_DAYS = 365;

/** What a kind can be tuned with. Every field is optional; the defaults above apply. */
export interface RandomOptions {
  /** password and text: number of characters. */
  length?: number;
  /** number: smallest and largest value. */
  min?: number;
  max?: number;
  /** date: how many days from today at the earliest and the latest (negative = in the past). */
  daysFrom?: number;
  daysTo?: number;
  /** email: the part after the @. */
  domain?: string;
}

const int = (min: number, max: number) => z.number().int().min(min).max(max).optional();

/** The option fields of a generateValue step. */
export const RandomOptionsShape = {
  length: int(4, 128),
  min: int(-1_000_000_000, 1_000_000_000),
  max: int(-1_000_000_000, 1_000_000_000),
  daysFrom: int(-36_500, 36_500),
  daysTo: int(-36_500, 36_500),
  domain: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/, 'Enter a domain such as example.test.')
    .max(100)
    .optional(),
};

const KEY = (s: string) => s.toLowerCase().replace(/[_-]/g, '');
const KIND_BY_KEY = new Map<string, GenerateKind>([
  ...GENERATE_KINDS.map((k) => [KEY(k), k] as const),
  ['string', 'text'],
  ['phonenumber', 'phone'],
  ['street', 'address'],
  ['guid', 'uuid'],
]);

/** A token such as {{random.email}}, {{random.number(1,100)}} or {{timestamp}}. */
export const RANDOM_TOKEN = /\{\{\s*((?:random\.[A-Za-z_]+(?:\([^(){}]*\))?)|timestamp)\s*\}\}/g;

export type ParsedToken =
  { ok: true; kind: GenerateKind; options: RandomOptions } | { ok: false; error: string };

const whole = (raw: string): number | undefined => {
  const t = raw.trim();
  return /^-?\d{1,10}$/.test(t) ? Number(t) : undefined;
};

/**
 * Reads the inside of a token ("random.number(1,100)", "timestamp"). Returns undefined when the
 * text is not a random token at all (so it can be a normal {{name}}), or an error with how to fix it.
 */
export function parseRandomToken(body: string): ParsedToken | undefined {
  const t = body.trim();
  if (t === 'timestamp') return { ok: true, kind: 'timestamp', options: {} };
  const m = /^random\.([A-Za-z_]+)(?:\(([^(){}]*)\))?$/.exec(t);
  if (!m) return undefined;
  const kind = KIND_BY_KEY.get(KEY(m[1]!));
  if (!kind)
    return {
      ok: false,
      error: `{{random.${m[1]!}}} is not a known value. Use one of: ${GENERATE_KINDS.map((k) => `random.${k}`).join(', ')}.`,
    };
  const args = m[2] === undefined || m[2].trim() === '' ? [] : m[2].split(',').map((a) => a.trim());
  const options: RandomOptions = {};
  const bad = (hint: string): ParsedToken => ({
    ok: false,
    error: `{{${t}}} is not written correctly. ${hint}`,
  });
  switch (kind) {
    case 'password':
    case 'text': {
      if (args.length > 1) return bad(`Use {{random.${kind}(8)}} with the number of characters.`);
      if (args.length === 1) {
        const n = whole(args[0]!);
        if (n === undefined || n < 4 || n > 128)
          return bad('The length must be a whole number from 4 to 128.');
        options.length = n;
      }
      break;
    }
    case 'number': {
      if (args.length === 1 || args.length > 2)
        return bad('Use {{random.number(1,100)}} with the smallest and the largest number.');
      if (args.length === 2) {
        const lo = whole(args[0]!);
        const hi = whole(args[1]!);
        if (lo === undefined || hi === undefined || lo > hi)
          return bad('Give two whole numbers, the smaller first.');
        options.min = lo;
        options.max = hi;
      }
      break;
    }
    case 'date': {
      if (args.length === 1 || args.length > 2)
        return bad('Use {{random.date(-30,30)}} with days from today, earliest first.');
      if (args.length === 2) {
        const from = whole(args[0]!);
        const to = whole(args[1]!);
        if (from === undefined || to === undefined || from > to)
          return bad('Give two whole numbers of days, the smaller first.');
        options.daysFrom = from;
        options.daysTo = to;
      }
      break;
    }
    case 'email': {
      if (args.length > 1) return bad('Use {{random.email(example.test)}} with one domain.');
      if (args.length === 1) {
        const d = RandomOptionsShape.domain.safeParse(args[0]);
        if (!d.success) return bad('The domain must look like example.test.');
        options.domain = d.data;
      }
      break;
    }
    default:
      if (args.length) return bad(`{{random.${kind}}} takes nothing in brackets.`);
  }
  return { ok: true, kind, options };
}

/** True when a value should be hidden in reports: passwords and anything named like a secret. */
export function isSecretGenerated(kind: GenerateKind, name: string): boolean {
  return kind === 'password' || /pass(word|wd)?|secret|token|api_?key|pwd/i.test(name);
}

/** The token that inserts a value of this kind, with its default options. */
export function tokenFor(kind: GenerateKind): string {
  if (kind === 'timestamp') return '{{timestamp}}';
  if (kind === 'text') return '{{random.string(10)}}';
  if (kind === 'number') return '{{random.number(1,100)}}';
  return `{{random.${kind}}}`;
}

/** Every random token in a text, with a problem sentence for each one that is written wrongly. */
export function randomTokenProblems(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(RANDOM_TOKEN)) {
    const p = parseRandomToken(m[1]!);
    if (p && !p.ok) out.push(p.error);
  }
  return out;
}

/** True when a text holds a random token. */
export function hasRandomToken(text: string): boolean {
  RANDOM_TOKEN.lastIndex = 0;
  const found = RANDOM_TOKEN.test(text);
  RANDOM_TOKEN.lastIndex = 0;
  return found;
}

/**
 * The first thing wrong with the random values of one step: a badly written {{random.x}} token in
 * any of its text, or a range whose smallest number is above its largest. Undefined when fine.
 */
export function randomStepProblems(step: object): string | undefined {
  const o = step as Record<string, unknown>;
  if (o.type === 'generateValue') {
    if (typeof o.min === 'number' && typeof o.max === 'number' && o.min > o.max)
      return 'The smallest number is larger than the largest. Swap them.';
    if (typeof o.daysFrom === 'number' && typeof o.daysTo === 'number' && o.daysFrom > o.daysTo)
      return 'The earliest day is after the latest day. Swap them.';
  }
  return randomTokenProblems(JSON.stringify(step))[0];
}
