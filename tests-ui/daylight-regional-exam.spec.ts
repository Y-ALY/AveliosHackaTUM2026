import { expect, test } from '@playwright/test';

test('the regional wrist exam shows the case-authored reaction in the clinic room', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.');
  await expect(page.getByRole('img', { name: /face view of Nora/ })).toBeVisible();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();

  const body = page.getByRole('group', { name: /full body view of Nora/ });
  await expect(body).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.scene-shell')).toHaveCSS('background-image', /daylight-room/, { pseudo: 'before' });
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/exams'));
  await page.getByRole('button', { name: 'Ask the patient to extend the right wrist' }).click();
  const exam = await response;
  expect(exam.status()).toBe(200);
  expect(await exam.json()).toMatchObject({ option_id: 'extend-right-wrist', reply: { pain_score: 6, expression: 'wince' } });
  await expect(body).toHaveAccessibleDescription(/wince/);
  await expect(page.locator('.exam-popover')).toContainText('Pain 6/10');
  await expect(body).toHaveAccessibleDescription(/neutral/);
  await expect(page.locator('.exam-dialogue')).toContainText((await exam.json()).reply.text);
});

test('a mesh palpation remains available when regional actions need a retry', async ({ page }) => {
  await page.route('**/exam-options', route => route.fulfill({ status: 503, json: { detail: 'Regional actions unavailable.' } }));
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  const body = page.getByRole('group', { name: /full body view/ });
  await expect(body).toHaveAttribute('aria-busy', 'false');
  const canvas = body.locator('canvas');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height * .4 } });
  await expect(page.getByRole('button', { name: 'Palpate here' })).toBeVisible();
  await page.getByRole('button', { name: 'Palpate here' }).click();
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('1');
  await page.unroute('**/exam-options');
  await page.getByRole('button', { name: 'Retry exam options' }).click();
  await expect(page.getByRole('button', { name: 'Inspect the abdomen' })).toBeVisible();
});
