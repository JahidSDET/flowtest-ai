import { describe, expect, it } from 'vitest';
import { describeApi, OpenApiError, readDocument } from '../src/library/openapi/parse.js';
import { negativeCases, stepsFor } from '../src/library/openapi/steps.js';

const v3 = `
openapi: 3.0.3
info: { title: Pets, version: '1.2' }
servers: [{ url: 'https://api.pets.test/v1' }]
paths:
  /pets/{petId}:
    parameters:
      - { name: petId, in: path, required: true, schema: { type: integer } }
    get:
      summary: Get a pet
      tags: [pets]
      parameters:
        - { name: expand, in: query, required: true, schema: { type: string, enum: [owner, vet] } }
        - { name: lang, in: query, schema: { type: string } }
      responses:
        '200':
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Pet' }
        '404': { description: nope }
  /pets:
    post:
      requestBody:
        content:
          application/json:
            schema: { $ref: '#/components/schemas/Pet' }
      responses: { '201': { description: made } }
components:
  schemas:
    Pet:
      type: object
      required: [id, name]
      properties:
        id: { type: integer }
        name: { type: string, example: Rex }
        parent: { $ref: '#/components/schemas/Pet' }
`;

describe('describeApi', () => {
  it('reads OpenAPI 3 with examples, required query values and answer fields', () => {
    const api = describeApi(readDocument(v3));
    expect(api).toMatchObject({
      title: 'Pets',
      version: '1.2',
      serverUrl: 'https://api.pets.test/v1',
      basePath: '/v1',
    });
    const get = api.operations.find((o) => o.key === 'GET /pets/{petId}')!;
    expect(get.examplePath).toBe('/v1/pets/1');
    expect(get.query).toEqual([{ name: 'expand', value: 'owner' }]);
    expect(get.status).toBe(200);
    expect(get.answerFields).toEqual(['id', 'name']);
    const post = api.operations.find((o) => o.method === 'POST')!;
    expect(JSON.parse(post.body!)).toMatchObject({ id: 1, name: 'Rex' });
    expect(post.status).toBe(201);
  });

  it('reads Swagger 2 and JSON', () => {
    const doc = {
      swagger: '2.0',
      info: { title: 'Old', version: '1' },
      host: 'old.test',
      schemes: ['https'],
      basePath: '/api',
      paths: {
        '/things': {
          post: {
            parameters: [
              {
                in: 'body',
                name: 'b',
                schema: { type: 'object', properties: { n: { type: 'integer' } } },
              },
            ],
            responses: { '200': { schema: { type: 'object', required: ['ok'] } } },
          },
        },
      },
    };
    const api = describeApi(readDocument(JSON.stringify(doc)));
    expect(api.serverUrl).toBe('https://old.test/api');
    expect(api.operations[0]).toMatchObject({ examplePath: '/api/things', answerFields: ['ok'] });
    expect(JSON.parse(api.operations[0]!.body!)).toEqual({ n: 1 });
  });

  it('changes the fingerprint only when something FlowTest uses changes', () => {
    const a = describeApi(readDocument(v3)).operations[0]!;
    const b = describeApi(readDocument(v3.replace('Get a pet', 'Fetch a pet'))).operations[0]!;
    const c = describeApi(readDocument(v3.replace('[owner, vet]', '[vet]'))).operations[0]!;
    expect(b.hash).toBe(a.hash);
    expect(c.hash).not.toBe(a.hash);
  });

  it('explains bad input in plain words', () => {
    expect(() => readDocument('{oops')).toThrow(OpenApiError);
    expect(() => describeApi({ info: {} })).toThrow(/not an OpenAPI 3 or Swagger 2/);
    expect(() => describeApi({ openapi: '3.0.0', paths: {} })).toThrow(/no operations/);
  });

  it('builds a starter test', () => {
    let n = 0;
    const op = describeApi(readDocument(v3)).operations.find((o) => o.method === 'GET')!;
    const steps = stepsFor(op, () => `s${++n}`);
    expect(steps.map((s) => s.type)).toEqual([
      'apiRequest',
      'apiAssert',
      'apiAssert',
      'apiAssert',
      'apiAssert',
      'apiAssert',
    ]);
    // The last check is the contract: the whole answer against the described schema.
    expect(steps[2]).toMatchObject({ check: 'header', path: 'content-type', compare: 'contains' });
    expect(steps[5]).toMatchObject({ check: 'jsonPath', path: '', compare: 'jsonSchema' });
    expect(steps[0]).toMatchObject({ url: '{{baseUrl}}/v1/pets/1', method: 'GET' });
    expect(steps[3]).toMatchObject({ check: 'jsonPath', path: '$.id', compare: 'exists' });
  });

  it('fills in $refs for the schema and stops at cycles', () => {
    const op = describeApi(readDocument(v3)).operations.find((o) => o.method === 'GET')!;
    const schema = JSON.parse(op.responseSchema!);
    expect(schema).toMatchObject({ type: 'object', required: ['id', 'name'] });
    expect(schema.properties.name).toEqual({ type: 'string' });
    expect(schema.properties.parent).toEqual({});
    expect(op.responseSchema).not.toContain('$ref');
  });

  it('flags operations that need sign-in and sends a token by default', () => {
    const doc = `
openapi: 3.0.3
info: { title: T, version: '1' }
security: [{ bearer: [] }]
paths:
  /items:
    post:
      requestBody:
        content:
          application/json:
            schema: { type: object, required: [name, qty], properties: { name: { type: string }, qty: { type: integer } } }
      responses: { '201': { description: ok } }
    get:
      security: []
      responses: { '200': { description: ok } }
`;
    const api = describeApi(readDocument(doc));
    const post = api.operations.find((o) => o.method === 'POST')!;
    expect(post.needsAuth).toBe(true);
    expect(api.operations.find((o) => o.method === 'GET')!.needsAuth).toBe(false);
    expect(stepsFor(post, () => 'x')[0]).toMatchObject({
      auth: { kind: 'bearer', token: '{{token}}' },
    });
    const cases = negativeCases(post, () => 'x');
    expect(cases.map((c) => c.id)).toEqual([
      'no-auth',
      'bad-token',
      'missing-name',
      'missing-qty',
      'wrong-type-name',
      'wrong-type-qty',
      'broken-json',
    ]);
    const noAuth = cases[0]!.steps[0] as { auth?: unknown };
    expect(noAuth.auth).toBeUndefined();
    const missing = cases[2]!.steps[0] as { body: { content: string } };
    expect(JSON.parse(missing.body.content)).toEqual({ qty: 1 });
    expect(cases[2]!.steps[1]).toMatchObject({ compare: 'oneOf', expected: '400, 422' });
    expect(
      negativeCases(
        api.operations.find((o) => o.method === 'GET')!,
        () => 'x',
      ),
    ).toEqual([]);
  });
});
