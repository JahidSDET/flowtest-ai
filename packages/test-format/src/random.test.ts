import { describe, expect, it } from 'vitest';
import {
  TestDefinitionSchema,
  describeStep,
  isSecretGenerated,
  parseRandomToken,
  tokenFor,
  type Step,
} from './index.js';

const def = (steps: object[]) => TestDefinitionSchema.safeParse({ schemaVersion: 5, steps });

describe('random tokens', () => {
  it('reads each token form', () => {
    expect(parseRandomToken('random.email')).toEqual({ ok: true, kind: 'email', options: {} });
    expect(parseRandomToken('random.email(acme.dev)')).toEqual({
      ok: true,
      kind: 'email',
      options: { domain: 'acme.dev' },
    });
    expect(parseRandomToken('random.number(1, 100)')).toEqual({
      ok: true,
      kind: 'number',
      options: { min: 1, max: 100 },
    });
    expect(parseRandomToken('random.string(8)')).toEqual({
      ok: true,
      kind: 'text',
      options: { length: 8 },
    });
    expect(parseRandomToken('random.firstName')).toMatchObject({ kind: 'firstName' });
    expect(parseRandomToken('random.first_name')).toMatchObject({ kind: 'firstName' });
    expect(parseRandomToken('timestamp')).toMatchObject({ kind: 'timestamp' });
    expect(parseRandomToken('orderNo')).toBeUndefined();
  });

  it('says how to fix a bad token', () => {
    expect(parseRandomToken('random.nope')).toMatchObject({ ok: false });
    expect(parseRandomToken('random.number(5)')).toMatchObject({ ok: false });
    expect(parseRandomToken('random.number(9,1)')).toMatchObject({ ok: false });
    expect(parseRandomToken('random.password(2)')).toMatchObject({ ok: false });
    expect(parseRandomToken('random.uuid(1)')).toMatchObject({ ok: false });
  });

  it('inserts a token that reads back as the same kind', () => {
    for (const kind of [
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
    ] as const) {
      const body = tokenFor(kind).slice(2, -2);
      expect(parseRandomToken(body)).toMatchObject({ ok: true, kind });
    }
  });

  it('treats passwords and secret-looking names as secret', () => {
    expect(isSecretGenerated('password', 'x')).toBe(true);
    expect(isSecretGenerated('text', 'apiToken')).toBe(true);
    expect(isSecretGenerated('email', 'newEmail')).toBe(false);
  });
});

describe('Generate a value step', () => {
  it('is accepted, described in plain words, and keeps its options', () => {
    const r = def([
      { id: 'a', type: 'generateValue', kind: 'email', name: 'newEmail' },
      { id: 'b', type: 'generateValue', kind: 'number', name: 'age', min: 18, max: 65 },
    ]);
    expect(r.success).toBe(true);
    const steps = r.data!.steps as Step[];
    expect(describeStep(steps[0]!)).toBe('Make a random email address and save it as {{newEmail}}');
    expect(describeStep(steps[1]!)).toBe(
      'Make a random number in a range from 18 to 65 and save it as {{age}}',
    );
  });

  it('refuses a missing kind, a bad name and a backwards range', () => {
    expect(def([{ id: 'a', type: 'generateValue', kind: 'nope', name: 'x' }]).success).toBe(false);
    expect(def([{ id: 'a', type: 'generateValue', kind: 'uuid', name: '1 bad' }]).success).toBe(
      false,
    );
    const r = def([{ id: 'a', type: 'generateValue', kind: 'number', name: 'n', min: 9, max: 1 }]);
    expect(r.success).toBe(false);
  });

  it('refuses a badly written token in any text', () => {
    const r = def([{ id: 'a', type: 'setVariable', name: 'x', value: '{{random.number(9,1)}}' }]);
    expect(r.success).toBe(false);
    expect(
      def([{ id: 'a', type: 'setVariable', name: 'x', value: '{{random.email}}' }]).success,
    ).toBe(true);
  });
});
