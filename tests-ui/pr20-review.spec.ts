import { expect, test } from '@playwright/test';
import { signInStudent } from './helpers/studentFlow';

test('a quick quote survives a reload before Notes is opened', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.locator('.scene-line .current-utterance').click();
  await expect(page.getByRole('status').filter({ hasText: 'Added to notes' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/I fell yesterday/);
});

test('engine links keep the selected patient and other URL settings', async ({ page }) => {
  await page.goto('/?engine=local&patient=ankle-twist&lang=en');
  await signInStudent(page);

  await expect(page.getByRole('heading', { name: 'Lena Ortiz, 24' })).toBeVisible();
  const voice = new URL(await page.getByRole('link', { name: 'Voice' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(voice.searchParams)).toEqual({ engine: 'live', patient: 'ankle-twist', lang: 'en' });
  await page.getByRole('button', { name: 'Open settings' }).click();
  const mock = new URL(await page.getByRole('link', { name: 'Scripted preview' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(mock.searchParams)).toEqual({ engine: 'mock', patient: 'ankle-twist', lang: 'en' });
});

test('the bundled sample debrief opens as white paper in dark mode without the case service', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/case-api/**', route => route.abort());
  await page.route('**/api/v1/**', route => route.abort());
  await page.goto('/?engine=local&debrief=fixture');
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Debrief' })).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('table', { name: 'Case, responses and notes' })).toBeVisible();
});

test('the entry screen offers student stats', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'View my stats' }).click();
  await expect(page.getByText('Your finished consultations appear here, newest first.')).toBeVisible();
});

test('Prescribe keeps Notes and Transcript within reach', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' })).toContainText('I fell yesterday');
  await page.getByRole('tab', { name: 'Notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toBeVisible();
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every phase fits a 390 px document', async ({ page }) => {
    await page.goto('/?role=student&engine=local');
    await page.getByRole('button', { name: 'Begin consultation' }).click();
    await expect(page.locator('.scene-line')).toContainText('right wrist');
    for (const name of ['Talk', 'Examine', 'Prescribe']) {
      await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(390);
    }
    await page.getByRole('button', { name: 'Show patient', exact: true }).click();
    const chart = page.getByRole('region', { name: 'Patient chart' });
    await expect(chart).toBeHidden();
    await page.getByRole('button', { name: 'Show patient chart' }).click();
    await expect(chart).toBeVisible();
  });
});
