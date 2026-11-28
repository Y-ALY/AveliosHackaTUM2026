import { expect, test } from '@playwright/test';

test('a quick quote survives a reload before Notes is opened', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.locator('.scene-line .current-utterance').click();
  await expect(page.getByRole('status').filter({ hasText: 'Added to notes' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/I fell yesterday/);
});

test('engine links keep the selected patient and other URL settings', async ({ page }) => {
  await page.goto('/?engine=local&patient=ankle-twist&lang=en');
  await expect(page.getByRole('heading', { name: 'Lena Ortiz, 24' })).toBeVisible();
  const voice = new URL(await page.getByRole('link', { name: 'Voice' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(voice.searchParams)).toEqual({ engine: 'live', patient: 'ankle-twist', lang: 'en' });
  await page.getByRole('button', { name: 'Settings' }).click();
  const mock = new URL(await page.getByRole('link', { name: 'Scripted preview' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(mock.searchParams)).toEqual({ engine: 'mock', patient: 'ankle-twist', lang: 'en' });
});

test('the bundled sample debrief opens without the case service', async ({ page }) => {
  await page.route('**/case-api/**', route => route.abort());
  await page.route('**/api/v1/**', route => route.abort());
  await page.goto('/?engine=local&debrief=fixture');
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Case, responses and notes' })).toBeVisible();
});

test('the entry screen offers the sample debrief from Settings', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Preview sample session' }).click();
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
});

test('Plan keeps Notes and Transcript within reach', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' })).toContainText('I fell yesterday');
  await page.getByRole('tab', { name: 'Notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toBeVisible();
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every phase fits a 390 px document', async ({ page }) => {
    await page.goto('/?engine=local');
    await page.getByRole('button', { name: 'Begin consultation' }).click();
    await expect(page.locator('.scene-line')).toContainText('right wrist');
    for (const name of ['Talk', 'Examine', 'Plan', 'Debrief']) {
      await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(390);
    }
  });
});
