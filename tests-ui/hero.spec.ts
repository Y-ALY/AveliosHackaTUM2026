import { expect, test } from '@playwright/test';

for (const role of ['student', 'teacher']) {
  test('the product name returns ' + role + ' to sign-in', async ({ page }) => {
    await page.goto('/?role=' + role + '&engine=local');
    await page.getByRole('link', { name: 'Virtual Interview Patient' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(new URL(page.url()).searchParams.has('role')).toBe(false);
  });
}
