import type { Prisma } from '@flowtest/db';
import type { SecretBox } from '@flowtest/server-kit';
import { seedProjectDefaults } from '../library/project-defaults.js';
import type { Step, TestDefinition } from '@flowtest/test-format';

const label = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });
const text = (value: string) => ({ locators: [{ kind: 'text' as const, value }] });

/** The public practice site the demo tests run against. Change the environment's address to point elsewhere. */
const DEMO_BASE_URL = 'https://the-internet.herokuapp.com';

const signIn: Step[] = [
  { id: 'si1', type: 'navigate', url: '{{baseUrl}}/login' },
  { id: 'si2', type: 'fill', target: label('Username'), value: '{{username}}' },
  { id: 'si3', type: 'fill', target: label('Password'), value: '{{password}}' },
  {
    id: 'si4',
    type: 'click',
    target: { locators: [{ kind: 'role', value: 'button', name: 'Login' }] },
  },
];

/**
 * What the setup wizard creates when "Add a sample project" is ticked: a project with a demo
 * environment, one step group and two small tests, so a new team has something to open, run and export.
 */
export async function createSampleProject(
  tx: Prisma.TransactionClient,
  box: SecretBox,
  organizationId: string,
  userId: string,
) {
  const project = await tx.project.create({
    data: {
      organizationId,
      name: 'Sample project',
      description:
        'A place to try FlowTest Genius on a public practice site. Rename or archive it any time.',
      createdById: userId,
    },
  });
  await tx.environment.create({
    data: { projectId: project.id, name: 'Demo', baseUrl: DEMO_BASE_URL, isDefault: true },
  });
  await tx.variable.createMany({
    data: [
      { projectId: project.id, key: 'username', value: 'tomsmith', isSecret: false },
      // A secret on purpose: it shows how masked variables work. Exports ask for it as an environment variable.
      {
        projectId: project.id,
        key: 'password',
        value: box.encrypt('SuperSecretPassword!'),
        isSecret: true,
      },
    ],
  });
  const suite = await tx.testSuite.create({ data: { projectId: project.id, name: 'Accounts' } });

  const group = await tx.stepGroup.create({
    data: {
      projectId: project.id,
      name: 'Sign in',
      description: 'Opens the sign-in page and submits the username and password variables.',
      createdById: userId,
      versions: {
        create: {
          version: 1,
          schemaVersion: 1,
          definition: { schemaVersion: 1, steps: signIn } as unknown as Prisma.InputJsonValue,
          createdById: userId,
        },
      },
    },
  });
  const useGroup: Step = { id: 'u1', type: 'useStepGroup', stepGroupId: group.id };

  const tests: { name: string; description: string; steps: Step[] }[] = [
    {
      name: 'Sign in with a valid account',
      description: 'The main path: a known user signs in and sees the secure area.',
      steps: [
        useGroup,
        { id: 'a1', type: 'assertUrl', url: '/secure', match: 'contains' },
        { id: 'a2', type: 'assertVisible', target: text('You logged into a secure area!') },
      ],
    },
    {
      name: 'A wrong password shows an error',
      description:
        'Changes the password variable to a wrong value, then expects the error message.',
      steps: [
        { id: 'b1', type: 'setVariable', name: 'password', value: 'not-the-password' },
        useGroup,
        { id: 'b2', type: 'assertVisible', target: text('Your password is invalid!') },
      ],
    },
  ];
  let position = 0;
  for (const t of tests) {
    const definition: TestDefinition = { schemaVersion: 1, steps: t.steps };
    await tx.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        name: t.name,
        description: t.description,
        status: 'READY',
        position: position++,
        createdById: userId,
        versions: {
          create: {
            version: 1,
            schemaVersion: 1,
            definition: definition as unknown as Prisma.InputJsonValue,
            createdById: userId,
          },
        },
      },
    });
  }
  await seedProjectDefaults(tx, project);
  return project;
}
