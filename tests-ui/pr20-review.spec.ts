import { expect, test } from '@playwright/test';

test('a quick quote survives a reload before Notes is opened', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.locator('.scene-line .current-utterance').click();
  await expect(page.getByRole('status').filter({ hasText: 'Added to notes' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/Hello./);
});

test('engine links keep the selected patient and other URL settings', async ({ page }) => {
  await page.goto('/?engine=local&patient=ankle-twist&lang=en');
  await expect(page.getByRole('heading', { name: 'Lena Ortiz' })).toBeVisible();
  const voice = new URL(await page.getByRole('link', { name: 'Voice' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(voice.searchParams)).toEqual({ engine: 'live', patient: 'ankle-twist', lang: 'en', input: 'voice' });
  await page.getByRole('button', { name: 'Settings' }).click();
  const mock = new URL(await page.getByRole('link', { name: 'Scripted preview' }).getAttribute('href') ?? '', page.url());
  expect(Object.fromEntries(mock.searchParams)).toEqual({ engine: 'mock', patient: 'ankle-twist', lang: 'en' });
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
  await expect(page.getByRole('dialog', { name: 'Transcript' })).toContainText('Hello.');
  await page.getByRole('tab', { name: 'Notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toBeVisible();
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every phase fits a 390 px document', async ({ page }) => {
    await page.goto('/?engine=local');
    await page.getByRole('button', { name: 'Begin consultation' }).click();
    await expect(page.locator('.scene-line')).toContainText('Hello.');
    for (const name of ['Talk', 'Examine', 'Plan', 'Debrief']) {
      await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(390);
    }
  });
});
