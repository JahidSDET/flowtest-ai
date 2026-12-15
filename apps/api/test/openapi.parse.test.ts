import { describe, expect, it } from 'vitest';
import { describeApi, OpenApiError, readDocument } from '../src/library/openapi/parse.js';
import { stepsFor } from '../src/library/openapi/steps.js';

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
    expect(steps.map((s) => s.type)).toEqual(['apiRequest', 'apiAssert', 'apiAssert', 'apiAssert']);
    expect(steps[0]).toMatchObject({ url: '{{baseUrl}}/v1/pets/1', method: 'GET' });
    expect(steps[2]).toMatchObject({ check: 'jsonPath', path: '$.id', compare: 'exists' });
  });
});
