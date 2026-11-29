import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';

test('a quick quote survives a reload before Notes is opened', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await page.locator('.scene-line .current-utterance').click();
  await expect(page.getByRole('status').filter({ hasText: 'Added to notes' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Nora Weber' })).toBeVisible();
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/Hello/);
});

test('engine links keep the explicit assignment and other URL settings', async ({ page }) => {
  await page.goto('/student?engine=local&patient=ankle-twist&lang=en');

  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  const voice = new URL(await page.getByRole('link', { name: 'Voice' }).getAttribute('href') ?? '', page.url());
  expect(voice.pathname).toBe('/student');
  expect(Object.fromEntries(voice.searchParams)).toEqual({ engine: 'live', patient: 'ankle-twist', lang: 'en', input: 'voice' });
  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('radio', { name: 'With companion' }).check();
  await settings.getByText('Scripted preview', { exact: true }).click();
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Scripted preview' })).toBeFocused();
  await page.getByRole('button', { name: 'Close settings' }).click();
  const url = new URL(page.url());
  expect(url.pathname).toBe('/student');
  expect(Object.fromEntries(url.searchParams)).toEqual({ engine: 'mock', patient: 'ankle-twist', lang: 'en', company: 'with' });
  await page.getByRole('button', { name: 'Open settings' }).click();
  await settings.getByRole('button', { name: 'Case text' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect(settings.getByRole('radio', { name: 'With companion' })).toBeChecked();
});

test('the bundled sample debrief opens as white paper in dark mode without the case service', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/case-api/**', route => route.abort());
  await page.route('**/api/v1/**', route => route.abort());
  await page.goto('/?engine=local&debrief=fixture');
  await expect(page).toHaveURL(/\/student\/sample-report\?engine=local$/);
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  await expect(page.getByRole('article', { name: 'Debrief' })).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible();
});

test('the entry screen offers student stats', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'View my stats' }).click();
  await expect(page.getByText('Your finished consultations appear here, newest first.')).toBeVisible();
});

test('Prescribe keeps Notes and Transcript within reach', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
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
    await startConsultation(page);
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

test('the offline sample report card shows a short summary and opens the transcript by keyboard on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/case-api/**', route => route.abort());
  await page.route('**/api/v1/**', route => route.abort());
  await page.goto('/?engine=local&debrief=fixture');
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  const card = page.getByRole('region', { name: 'Summary' });
  await expect(card).toContainText('Suspected scaphoid fracture following acute trauma.');
  await expect(card).toContainText('4 of 4 confirmed');
  const strength = page.getByRole('region', { name: 'What worked' });
  await expect(strength).toContainText('What brings you in today?');
  await expect(strength).toContainText('could barely turn the front-door key');
  const practice = page.getByRole('region', { name: 'Next practice' });
  await expect(practice).toContainText('Ask the patient to repeat the answer about medications');
  await expect(practice).toContainText('Do you take any medications?');
  await expect(practice).toContainText('Meds: paracetamol 500 mg last night.');
  await expect(practice).not.toContainText('I took one 500-milligram');
  const exams = page.getByRole('region', { name: 'Exam actions' });
  await expect(exams).toContainText('Focal tenderness to palpation');
  await expect(exams).toContainText(/connect.*scaphoid fracture.*imaging/i);
  await expect(page.getByRole('region', { name: 'Written plan' })).toContainText('if first film is normal');
  const transcript = page.getByRole('region', { name: 'Transcript', exact: true });
  await expect(transcript).toBeHidden();
  const toggle = page.getByText('View transcript', { exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(transcript).toContainText('Do you take any medications?');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Space');
  await expect(transcript).toBeHidden();
  await expect(toggle).toBeFocused();
});
