import type { Step } from '@flowtest/test-format';
import type { ExportInput } from './types.js';

const role = (value: string, name?: string) => ({
  locators: [{ kind: 'role' as const, value, ...(name ? { name } : {}) }],
});
const label = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });

/** Steps shared by both sample tests: sign in to the demo app. */
const signInSteps: Step[] = [
  { id: 'g1', type: 'navigate', url: '{{baseUrl}}/login' },
  { id: 'g2', type: 'fill', target: label('Email'), value: '{{email}}' },
  { id: 'g3', type: 'fill', target: label('Password'), value: '{{password}}' },
  { id: 'g4', type: 'click', target: role('button', 'Sign in') },
];

/**
 * The sample project used by golden-file tests and by the export-run check in CI.
 * The demo app it targets is in ../demo/server.mjs.
 */
export const sampleExport: ExportInput = {
  projectName: 'Sample project',
  baseUrl: 'http://localhost:4173',
  flowtestVersion: '0.1.0',
  variables: [
    { key: 'email', value: 'demo@example.com', isSecret: false },
    { key: 'DEMO_PASSWORD', value: null, isSecret: true },
  ],
  stepGroups: [{ id: 'group-sign-in', name: 'Sign in', steps: signInSteps }],
  tests: [
    {
      id: 't1',
      name: 'Sign in and see the dashboard',
      description: 'The main path every user takes.',
      version: 3,
      folder: ['Accounts'],
      definition: {
        schemaVersion: 1,
        steps: [
          { id: 'a1', type: 'setVariable', name: 'password', value: '{{DEMO_PASSWORD}}' },
          { id: 'a2', type: 'useStepGroup', stepGroupId: 'group-sign-in' },
          { id: 'a3', type: 'assertUrl', url: '/dashboard', match: 'contains' },
          {
            id: 'a4',
            type: 'assertText',
            target: role('heading', 'Welcome back'),
            text: 'Welcome back, demo',
            match: 'contains',
          },
          {
            id: 'a5',
            type: 'assertVisible',
            target: { locators: [{ kind: 'testId', value: 'logout' }] },
          },
          { id: 'a6', type: 'click', target: { locators: [{ kind: 'text', value: 'Sign out' }] } },
          { id: 'a7', type: 'assertUrl', url: '{{baseUrl}}/login', match: 'equals' },
        ],
      },
    },
    {
      id: 't2',
      name: 'Sign-in attempts',
      version: 1,
      folder: ['Accounts'],
      definition: {
        schemaVersion: 1,
        dataTableId: 'table-logins',
        steps: [
          { id: 'b1', type: 'useStepGroup', stepGroupId: 'group-sign-in' },
          {
            id: 'b2',
            type: 'assertText',
            target: { locators: [{ kind: 'css', value: '#message' }] },
            text: '{{expected}}',
            match: 'contains',
          },
        ],
      },
      dataTable: {
        name: 'Sign-in attempts',
        columns: ['email', 'password', 'expected'],
        rows: [
          { email: 'demo@example.com', password: 'demo-pass', expected: 'Welcome back, demo' },
          { email: 'demo@example.com', password: 'wrong', expected: "That password isn't right" },
          { email: "o'brien@example.com", password: 'x', expected: 'No account for' },
        ],
      },
    },
    {
      id: 't3',
      name: 'Pick a plan',
      version: 2,
      definition: {
        schemaVersion: 1,
        steps: [
          { id: 'c1', type: 'navigate', url: '{{baseUrl}}/plans' },
          { id: 'c2', type: 'select', target: label('Plan'), option: 'Team' },
          { id: 'c3', type: 'check', target: label('I agree to the terms'), checked: true },
          { id: 'c4', type: 'hover', target: role('button', 'Choose plan') },
          { id: 'c5', type: 'pressKey', key: 'Tab' },
          { id: 'c6', type: 'waitFor', milliseconds: 250 },
          { id: 'c7', type: 'waitFor', target: role('button', 'Choose plan') },
          { id: 'c8', type: 'click', target: role('button', 'Choose plan') },
          { id: 'c9', type: 'assertValue', target: label('Plan'), value: 'team' },
          { id: 'c10', type: 'pressKey', key: 'Enter', target: label('Plan') },
        ],
      },
    },
  ],
};
