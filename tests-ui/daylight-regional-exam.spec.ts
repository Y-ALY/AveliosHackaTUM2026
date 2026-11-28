import { expect, test } from '@playwright/test';

test('the regional wrist exam shows the case-authored reaction in the clinic room', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('right wrist');
  await expect(page.getByRole('img', { name: /face view of Nora/ })).toBeVisible();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();

  const body = page.getByRole('group', { name: /full body view of Nora/ });
  await expect(body).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.exam-model-panel .patient-model')).toHaveCSS('background-image', /daylight-room/);
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/exams'));
  await page.getByRole('button', { name: 'Ask the patient to extend the right wrist' }).click();
  const exam = await response;
  expect(exam.status()).toBe(200);
  expect(await exam.json()).toMatchObject({ option_id: 'extend-right-wrist', reply: { pain_score: 6, expression: 'wince' } });
  await expect(body).toHaveAccessibleDescription(/wince/);
  await expect(body).toHaveAccessibleDescription(/neutral/);
});
