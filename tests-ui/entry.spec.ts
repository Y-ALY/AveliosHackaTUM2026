import { expect, test } from '@playwright/test';

test('the handoff names the next patient and starts the consultation', async ({ page }) => {
  await page.goto('/?engine=local');
  await expect(page.getByRole('heading', { name: 'Nora Weber' })).toHaveCSS('font-size', '36px');
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.', { timeout: 20000 });
});

test('another patient can be chosen before beginning', async ({ page }) => {
  await page.goto('/?engine=live');
  const choose = page.getByRole('button', { name: 'Choose another patient' });
  await expect(choose).toBeVisible();
  await choose.click();
  await page.getByRole('radiogroup', { name: 'Patients' }).getByRole('radio', { name: 'Lena Ortiz' }).check();
  await page.getByRole('button', { name: 'Close Patients' }).click();
  await expect(page.getByRole('heading', { name: 'Lena Ortiz' })).toBeVisible();
  await page.getByRole('link', { name: 'Text', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lena Ortiz' })).toBeVisible();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.', { timeout: 20000 });
});

test('voice mode never claims the microphone is ready before connecting', async ({ page }) => {
  await page.goto('/?engine=live');
  await expect(page.getByText('Microphone ready')).toHaveCount(0);
  await expect(page.getByText('Voice: your browser will ask for microphone access when you begin. You can switch to text any time.')).toBeVisible();
});

test('a failed connection can be retried from the handoff', async ({ page }) => {
  await page.route('**/case-api/api/v1/sessions', route => route.fulfill({
    status: 503, json: { detail: 'Case service unavailable' },
  }), { times: 1 });
  await page.goto('/?engine=local');
  const begin = page.getByRole('button', { name: 'Begin consultation' });
  await expect(begin).toBeVisible();
  await begin.click();
  await expect(page.getByRole('alert')).toContainText('Case service unavailable');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.', { timeout: 20000 });
});
