import { expect, test } from '@playwright/test';

test('the product name returns the student from stats to the Waiting room', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'View my stats' }).click();
  await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
});

test('the product name returns the teacher to the mode chooser', async ({ page }) => {
  await page.goto('/teacher?engine=local');
  await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});
