import { expect, test } from '@playwright/test';

/** Choosing a phone and adding touch steps (runs after the journey, which leaves the Owner behind). */
const PASSWORD = 'correct horse battery';

test('a test gets a swipe step and runs on an iPhone', async ({ page }) => {
  const shots = process.env.SHOTS;
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('olive@acme.test');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#main')).toBeVisible();
  const headers = { Origin: new URL(page.url()).origin };
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`/api/v1${path}`, { data, headers });
    expect(res.status()).toBe(201);
    return (await res.json()) as { id: string };
  };
  const project = await post('/projects', { name: 'Phones' });
  await post(`/projects/${project.id}/environments`, {
    name: 'Shop',
    baseUrl: 'https://shop.test',
  });
  const made = await post(`/projects/${project.id}/tests`, {
    name: 'Browse on a phone',
    definition: {
      schemaVersion: 2,
      steps: [{ id: 's1', type: 'navigate', url: '{{baseUrl}}/' }],
    },
  });

  // A swipe: which way, how far and, if wanted, on what.
  await page.goto(`/projects/${project.id}/tests/${made.id}`);
  await page.getByLabel('Add a step').selectOption({ label: 'Swipe (phone)' });
  await page.getByRole('button', { name: 'Add step' }).click();
  await expect(page.getByText('Works only in a run on a phone')).toBeVisible();
  await page.getByLabel('Which way the finger moves').selectOption('left');
  await page.getByLabel('How far').selectOption('long');
  await expect(page.getByText('Swipe left on the page (long)')).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/swipe-step.png` });

  // The device sits next to the browser; Firefox cannot act as a phone.
  await page.goto(`/projects/${project.id}/runs`);
  await page.getByLabel('Choose a test case').selectOption({ label: 'Browse on a phone' });
  const device = page.getByLabel('Device').last();
  await device.selectOption({ label: 'iPhone 17' });
  const firefox = page.getByLabel('Browser').last().locator('option', { hasText: 'Firefox' });
  await expect(firefox).toHaveAttribute('disabled');
  if (shots) await page.screenshot({ path: `${shots}/device-choice.png`, fullPage: true });
  await page.getByRole('button', { name: 'Run test' }).click();
  await expect(page.getByText('· iPhone 17')).toBeVisible();
});
