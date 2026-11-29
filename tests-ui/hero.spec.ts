import { expect, test } from '@playwright/test';

test('the product name returns the student from stats to the Waiting room', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'View my stats' }).click();
  await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
});

test('the product name returns the teacher to sign-in', async ({ page }) => {
  await page.goto('/?role=teacher&engine=local');
  await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(new URL(page.url()).searchParams.has('role')).toBe(false);
});
