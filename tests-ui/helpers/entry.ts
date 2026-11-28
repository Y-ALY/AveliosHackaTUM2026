import type { Page } from '@playwright/test';

export async function choosePatient(page: Page, name: string) {
  await page.getByRole('button', { name: 'Choose another patient' }).click();
  const drawer = page.getByRole('dialog', { name: 'Patients' });
  await drawer.getByRole('radio', { name, exact: true }).check();
  await drawer.getByRole('button', { name: 'Close Patients' }).click();
}
