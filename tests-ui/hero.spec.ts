import { expect, test } from '@playwright/test';

test('the landing page shows the first exchange with the patient and leads students and teachers in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Practise patient interviews with a virtual patient' })).toBeAttached();
  const exchange = page.getByRole('figure', { name: 'A consultation with Nora Weber' });
  await expect(exchange.getByText('What brings you in today?')).toBeVisible();
  await expect(exchange.getByText(/^My wrist hurts\. I slipped on wet steps/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How a consultation runs' })).toBeVisible();

  await page.getByRole('button', { name: 'Start a consultation' }).click();
  await expect(page.getByRole('button', { name: 'Begin consultation' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'I’m a teacher' }).click();
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Student mode' }).click();
  await expect(page.getByRole('button', { name: 'Begin consultation' })).toBeVisible();
});

test('links with app settings open the app directly, without the landing page', async ({ page }) => {
  await page.goto('/?engine=local');
  await expect(page.getByRole('button', { name: 'Begin consultation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start a consultation' })).toHaveCount(0);
});
