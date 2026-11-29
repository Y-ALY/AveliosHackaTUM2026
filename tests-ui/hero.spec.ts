import { expect, test } from '@playwright/test';

test('the front door shows Cue, then lets the visitor choose student or teacher mode', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Cue', exact: true })).toBeAttached();
  await expect(page.locator('canvas.particle-field')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('canvas')).toHaveCount(1); // Particles only: no 3D patient on the front door.

  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/#choose$/);
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeFocused();
  await page.getByRole('button', { name: /^Student mode/ }).click();
  await expect(page.getByRole('button', { name: 'Begin consultation' })).toBeVisible();
  await expect(page).not.toHaveURL(/#choose/);

  await page.goto('/#choose');
  await page.getByRole('button', { name: /^Teacher mode/ }).click();
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
});

test('Back from the mode choice returns to Cue, and links with app settings skip the front door', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible();

  await page.goto('/?engine=local');
  await expect(page.getByRole('button', { name: 'Begin consultation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get started' })).toHaveCount(0);
});

test('the product name goes back to the student or teacher choice', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
  await page.getByRole('button', { name: /^Teacher mode/ }).click();
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  // Already on the bare address: the link only changes the hash, and the app still returns to the choice.
  await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
});
