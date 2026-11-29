import { expect, type Page } from '@playwright/test';

export async function signInStudent(page: Page, name = 'Alex Student') {
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Sign in as student' }).click();
}

export async function finishConsultation(page: Page) {
  await page.getByRole('button', { name: 'Finish consultation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Finish consultation?' });
  await dialog.getByRole('button', { name: 'Finish consultation and view report card' }).click();
}

export async function exportSession(page: Page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export session' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  return download;
}

/** Starts a consultation from the waiting room: opens the first patient card when none is open, then begins.
 * An assigned link (?patient=) has no cards, only "Accept next patient". */
export async function startConsultation(page: Page) {
  const begin = page.getByRole('button', { name: /^(Begin consultation|Accept next patient)$/ });
  const firstCard = page.getByRole('list', { name: 'Patients' }).getByRole('button').first();
  await expect(begin.or(firstCard).first()).toBeVisible();
  if (!await begin.isVisible()) await firstCard.click();
  await begin.click();
}
