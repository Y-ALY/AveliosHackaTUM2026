import type { Page } from '@playwright/test';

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

export async function startConsultation(page: Page) {
  await page.getByRole('button', { name: /^(Accept next patient|Begin consultation)$/ }).click();
}
