import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';

test('the Cue icon opens the same mode chooser from student and teacher mode', async ({ page }) => {
  await page.goto('/student?engine=local');
  await startConsultation(page);
  await page.locator('.scene-bar .cue-header-start > :first-child').and(page.getByRole('link', { name: 'Cue: choose student or teacher mode' })).click();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeFocused();
  await page.getByRole('link', { name: 'Teacher mode', exact: true }).click();
  await expect(page).toHaveURL(/\/teacher(?:\?|$)/);
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  await page.locator('.teacher-bar .cue-header-start > :first-child').and(page.getByRole('link', { name: 'Cue: choose student or teacher mode' })).click();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeFocused();
  await page.getByRole('link', { name: 'Student mode', exact: true }).click();
  await expect(page).toHaveURL(/\/student(?:\?|$)/);
  await expect(page.getByRole('button', { name: /^(Begin consultation|Accept next patient)$/ }).or(page.getByRole('list', { name: 'Patients' })).first()).toBeVisible();
});
