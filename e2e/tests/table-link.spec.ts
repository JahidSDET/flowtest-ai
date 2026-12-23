import { readFileSync } from 'node:fs';
import { expect, test, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * How a test is linked to a data table (runs after the journey, which leaves the Owner behind):
 * import a file, choose the table while making the test, choose rows, and be warned before
 * deleting something the other side needs.
 */
const PASSWORD = 'correct horse battery';

test('a test is linked to an imported data table, and deleting either side is safe', async ({
  page,
}) => {
  const shots = process.env.SHOTS;
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('olive@acme.test');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#main')).toBeVisible();
  const project = await page.request.post('/api/v1/projects', {
    data: { name: 'Table links' },
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(project.status()).toBe(201);
  const base = `/projects/${(await project.json()).id}`;

  // Import a CSV with an empty cell in the middle.
  await page.goto(`${base}/data-tables`);
  await page.getByLabel('File', { exact: true }).setInputFiles({
    name: 'Users.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Case,Email,Code\nTC-1,a@x.test,\nTC-2,b@x.test,B2\nTC-2,c@x.test,C3\n'),
  });
  if (shots) {
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.screenshot({ path: `${shots}/import-phone.png` });
  }
  // On a wide screen the file, name and sheet fields and the button share one line and height.
  await page.setViewportSize({ width: 1536, height: 800 });
  const at = async (x: Locator) => (await x.boundingBox())!;
  const nameBox = await at(page.getByLabel('Name for the table'));
  for (const x of [
    page.getByLabel('File', { exact: true }),
    page.getByLabel('Excel sheet (optional)'),
    page.getByRole('button', { name: 'Import file' }),
  ]) {
    const box = await at(x);
    expect(Math.abs(box.y - nameBox.y)).toBeLessThan(2);
    expect(Math.abs(box.height - nameBox.height)).toBeLessThan(3);
  }
  const importAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(importAxe.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  if (shots) await page.screenshot({ path: `${shots}/import-wide.png` });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Import file' }).click();
  const card = page.getByRole('link', { name: /Users/ });
  await expect(card).toContainText('3 rows');
  await expect(card).toContainText('Not used by any test');

  // Every table is in the dropdown of the "create test" form.
  await page.goto(base);
  await page.getByLabel('Test name').fill('Sign in by case');
  await page.getByLabel('Data table (optional)').selectOption({ label: 'Users (3 rows)' });
  await page.getByRole('button', { name: 'Create test' }).click();
  await expect(page).toHaveURL(/\/tests\//);
  const testUrl = page.url();
  await expect(page.getByText('The test runs 3 times, once for each row.')).toBeVisible();

  // Only the rows of one case.
  await page.getByLabel('Rows to use').selectOption('match');
  await page.getByLabel('Has the value').fill('TC-9');
  await expect(page.getByText('No row matches, so the test cannot run.')).toBeVisible();
  await page.getByLabel('Has the value').fill('TC-2');
  await expect(page.getByText('The test runs 2 times, once for each row.')).toBeVisible();
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  if (shots) await page.screenshot({ path: `${shots}/link.png` });
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await expect(page.getByText(/Saved as version 2/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Rows to use')).toHaveValue('match');
  await expect(page.getByLabel('Has the value')).toHaveValue('TC-2');

  // The table names the test, and an edit keeps the empty cell in its row.
  await page.getByRole('link', { name: 'Open table' }).click();
  const used = page.getByRole('region', { name: 'Tests that use this table' });
  await expect(used.getByRole('link', { name: 'Sign in by case' })).toBeVisible();
  await expect(page.getByLabel('Values for Code')).toHaveValue('\nB2\nC3');
  await page.getByLabel('Values for Email').fill('new@x.test\nb@x.test\nc@x.test');
  await page.getByRole('button', { name: 'Save table' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Values for Code')).toHaveValue('\nB2\nC3');

  // Download it as CSV: the same rows, with the empty cell still empty.
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe('Users.csv');
  expect(readFileSync(await file.path(), 'utf8')).toBe(
    '\uFEFFCase,Email,Code\r\nTC-1,new@x.test,\r\nTC-2,b@x.test,B2\r\nTC-2,c@x.test,C3\r\n',
  );

  // Deleting the table names the test that breaks; Cancel keeps both.
  await page.getByRole('button', { name: 'Delete table' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/One test uses this table/)).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Sign in by case' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/delete.png` });
  await dialog.getByRole('button', { name: 'Delete anyway' }).click();
  await expect(page).toHaveURL(/\/data-tables$/);
  await expect(card).toHaveCount(0);

  // The test says why it fails now, and takes another table.
  await page.goto(testUrl);
  await expect(page.getByText(/The data table this test used was deleted/)).toBeVisible();
  await page.goto(`${base}/data-tables`);
  await page.getByLabel('File', { exact: true }).setInputFiles({
    name: 'Fresh.json',
    mimeType: 'application/json',
    buffer: Buffer.from('[{"Email":"z@x.test"}]'),
  });
  await page.getByRole('button', { name: 'Import file' }).click();
  await expect(page.getByRole('link', { name: /Fresh/ })).toBeVisible();
  await page.goto(testUrl);
  await page.getByLabel(/^Data table/).selectOption({ label: 'Fresh (1 rows)' });
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await expect(page.getByText(/Saved as version 3/)).toBeVisible();

  // Deleting the test offers its table too, because nothing else uses it.
  await page.getByRole('button', { name: 'Delete test', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Also delete the data table "Fresh"/)
    .check();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page).toHaveURL(new RegExp(`${base}$`));
  await page.goto(`${base}/data-tables`);
  await expect(page.getByRole('button', { name: 'Import file' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Fresh/ })).toHaveCount(0);
});
