import { expect, test } from '@playwright/test';
import { signInStudent } from './helpers/studentFlow';

test('a quick quote survives a reload before Notes is opened', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await page.locator('.scene-line .current-utterance').click();
  await expect(page.getByRole('status').filter({ hasText: 'Added to notes' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/Hello/);
});

test('engine links keep the explicit assignment and other URL settings', async ({ page }) => {
  await page.goto('/?engine=local&patient=ankle-twist&lang=en');
  await signInStudent(page);

  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  const voice = new URL(await page.getByRole('link', { name: 'Voice' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(voice.searchParams)).toEqual({ engine: 'live', patient: 'ankle-twist', lang: 'en', input: 'voice' });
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
  await page.getByText('View review', { exact: true }).click();
  await expect(page.getByRole('table', { name: 'Case, responses and notes' })).toBeVisible();
});

test('the entry screen offers student stats', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'View my stats' }).click();
  await expect(page.getByText('Your finished consultations appear here, newest first.')).toBeVisible();
});

test('Prescribe keeps Notes and Transcript within reach', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' })).toContainText('Hello.');
  await page.getByRole('tab', { name: 'Notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toBeVisible();
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every phase fits a 390 px document', async ({ page }) => {
    await page.goto('/?role=student&engine=local&patient=wrist-fall');
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    await expect(page.locator('.scene-line')).toContainText('Hello.');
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

test('the offline sample report card shows the evidence and opens its full review by keyboard on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/case-api/**', route => route.abort());
  await page.route('**/api/v1/**', route => route.abort());
  await page.goto('/?engine=local&debrief=fixture');
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  const card = page.getByRole('region', { name: 'Summary' });
  await expect(card.getByRole('heading', { name: 'Suspected scaphoid fracture following acute trauma.' })).toHaveCSS('font-size', '36px');
  await expect(card.getByText('No imaging result is part of the encounter.', { exact: true })).toBeVisible();
  expect(await card.locator('.debrief-verbatim').textContent()).toBe('Suspected scaphoid fracture after a fall on the outstretched hand.\nAlternatives: distal radius fracture, wrist sprain.');
  await expect(card).toContainText('4 of 4 confirmed · mechanism, timing, location, function');
  await expect(card).toContainText('Turn 1 · Audio played');
  await expect(card.getByRole('heading', { name: 'Next practice' })).toHaveCount(1);
  await expect(card).toContainText('Ask the patient to repeat the answer about medications before recording it.');
  await expect(card).toContainText('Turn 10 · Audio cut off · Your question · “Do you take any medications?”');
  const table = page.getByRole('table', { name: 'Case, responses and notes' });
  await expect(table).toBeHidden();
  const toggle = page.getByText('View review', { exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(table).toBeVisible();
  const findings = page.getByRole('region', { name: 'What the patient told you' });
  await expect(findings).toContainText('Missed (0)');
  expect((await findings.boundingBox())!.y).toBeLessThan((await table.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Space');
  await expect(table).toBeHidden();
  await expect(toggle).toBeFocused();
});
