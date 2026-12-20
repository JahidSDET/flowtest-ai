import { createHash, randomUUID } from 'node:crypto';
import { Faker, base, en } from '@faker-js/faker';
import {
  DEFAULT_DATE_DAYS,
  DEFAULT_EMAIL_DOMAIN,
  DEFAULT_NUMBER_MAX,
  DEFAULT_NUMBER_MIN,
  DEFAULT_PASSWORD_LENGTH,
  DEFAULT_TEXT_LENGTH,
  RANDOM_TOKEN,
  isSecretGenerated,
  parseRandomToken,
  type GenerateKind,
  type RandomOptions,
} from '@flowtest/test-format';

/** One value made during a run, for the "Generated values" section of the report. */
export interface GeneratedValue {
  /** The name later steps use ({{name}}), or the token text for a value made on the spot. */
  name: string;
  kind: GenerateKind;
  value: string;
  /** Passwords and secret-looking names: shown as •••• in reports. */
  secret: boolean;
  /**
   * Where it came from: a "Generate a value" step (carried on to later tests of the suite run), a
   * data table cell, or a {{random.x}} token.
   */
  source: 'step' | 'table' | 'token';
}

const SYMBOLS = '!@#$%^&*-_=+?';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';

const asciiWord = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase();

const seedNumber = (s: string) => createHash('sha256').update(s).digest().readUInt32BE(0);

const tokenName = (kind: GenerateKind) => (kind === 'timestamp' ? 'timestamp' : `random.${kind}`);

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Makes the random values of one test pass. The same seed and the same name give the same value,
 * so a named value stays put for the whole run; values made on the spot are new every time.
 * Realistic names and addresses come from faker; nothing here reads the network.
 */
export class RandomSource {
  private readonly faker = new Faker({ locale: [en, base] });
  private readonly named = new Map<string, string>();
  private counter = 0;
  private readonly runs = new Map<string, number>();

  constructor(
    readonly seed: string = randomUUID(),
    private readonly now: () => number = Date.now,
    private readonly onGenerated?: (g: GeneratedValue) => void,
  ) {}

  /** How many times this place (a step) asked before, so a step in a Repeat makes a new value each round. */
  nextRun(place: string): number {
    const n = this.runs.get(place) ?? 0;
    this.runs.set(place, n + 1);
    return n;
  }

  /** A value of `kind`. With a `name` the value is remembered, so asking again returns it. */
  generate(
    kind: GenerateKind,
    options: RandomOptions = {},
    name?: string,
    salt = '',
    label?: string,
  ): string {
    const key = name === undefined ? undefined : `${name}${salt}`;
    const memo =
      key === undefined ? undefined : `${key}\u0000${kind}\u0000${JSON.stringify(options)}`;
    if (memo !== undefined && this.named.has(memo)) return this.named.get(memo)!;
    this.faker.seed(seedNumber(`${this.seed}\u0000${key ?? `~${String(this.counter++)}`}`));
    const value = this.make(kind, options);
    if (memo !== undefined) this.named.set(memo, value);
    this.onGenerated?.({
      name: label ?? name ?? tokenName(kind),
      kind,
      value,
      secret: isSecretGenerated(kind, label ?? name ?? ''),
      source: label === undefined ? (name === undefined ? 'token' : 'step') : 'table',
    });
    return value;
  }

  /**
   * Replaces every random token in a text. A badly written token throws an error that says how to
   * fix it. `scope` names the place the text comes from (a data table column), which makes the
   * values of that place stable.
   */
  expand(text: string, scope?: string): string {
    if (!text.includes('{{')) return text;
    let index = 0;
    return text.replace(RANDOM_TOKEN, (whole, body: string) => {
      const parsed = parseRandomToken(body);
      if (!parsed) return whole;
      if (!parsed.ok) throw new Error(parsed.error);
      const name = scope === undefined ? undefined : `${scope}#${String(index++)}`;
      return this.generate(parsed.kind, parsed.options, name, '', scope);
    });
  }

  private make(kind: GenerateKind, o: RandomOptions): string {
    const f = this.faker;
    switch (kind) {
      case 'firstName':
        return f.person.firstName();
      case 'lastName':
        return f.person.lastName();
      case 'fullName':
        return `${f.person.firstName()} ${f.person.lastName()}`;
      case 'username': {
        const sep = f.helpers.arrayElement(['_', '.', '']);
        return `${asciiWord(f.person.firstName())}${sep}${asciiWord(f.person.lastName())}${f.string.numeric(3)}`;
      }
      case 'email': {
        const local = `${asciiWord(f.person.firstName())}.${asciiWord(f.person.lastName())}.${f.string.alphanumeric({ length: 5, casing: 'lower' })}`;
        return `${local}@${o.domain ?? DEFAULT_EMAIL_DOMAIN}`;
      }
      case 'password': {
        const length = o.length ?? DEFAULT_PASSWORD_LENGTH;
        const pick = (set: string) => f.helpers.arrayElement([...set]);
        const all = UPPER + LOWER + DIGITS + SYMBOLS;
        const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
        while (chars.length < length) chars.push(pick(all));
        return f.helpers.shuffle(chars).join('');
      }
      case 'phone':
        // 555-01xx numbers are reserved for fiction, so they never ring a real phone.
        return `202-555-01${f.string.numeric(2)}`;
      case 'address':
        return `${f.location.streetAddress()}, ${f.location.city()}, ${f.location.state({ abbreviated: true })} ${f.location.zipCode()}`;
      case 'company':
        return f.company.name();
      case 'uuid':
        return f.string.uuid();
      case 'number':
        return String(
          f.number.int({ min: o.min ?? DEFAULT_NUMBER_MIN, max: o.max ?? DEFAULT_NUMBER_MAX }),
        );
      case 'date': {
        const days = f.number.int({
          min: o.daysFrom ?? -DEFAULT_DATE_DAYS,
          max: o.daysTo ?? DEFAULT_DATE_DAYS,
        });
        return isoDay(new Date(this.now() + days * 86_400_000));
      }
      case 'timestamp':
        return String(this.now());
      case 'text':
        return f.string.alphanumeric({
          length: o.length ?? DEFAULT_TEXT_LENGTH,
          casing: 'lower',
        });
    }
  }
}

const SOURCES = new WeakMap<object, RandomSource>();

/** Lets `expandRandom` find the source for a run's variables. */
export function bindRandom(vars: Record<string, string>, source: RandomSource): void {
  SOURCES.set(vars, source);
}

export const randomOf = (vars: Record<string, string>): RandomSource | undefined =>
  SOURCES.get(vars);

/** Replaces the random tokens in a text when the variables have a source; otherwise leaves it as is. */
export function expandRandom(text: string, vars: Record<string, string>): string {
  const source = SOURCES.get(vars);
  return source ? source.expand(text) : text;
}
