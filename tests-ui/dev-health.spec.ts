import { expect, test } from '@playwright/test';

for (const issue of [
  { type: 'extra_forbidden', loc: ['body', 'delivered_sequences'] },
  { type: 'missing', loc: ['body', 'new_required_field'] },
]) {
  test(`a case schema mismatch (${issue.type}) explains how to restart`, async ({ page }) => {
    await page.route('**/case-api/api/v1/sessions/*/utterances', route => route.fulfill({
      status: 422, json: { detail: [issue] },
    }));
    await page.goto('/?role=student&engine=local&patient=wrist-fall');
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    await expect(page.locator('.scene-line')).toContainText('Hello.', { timeout: 20000 });
    const question = page.getByRole('textbox', { name: 'Your question to the patient' });
    await question.fill('What brings you in today?');
    await question.press('Enter');
    await expect(page.getByRole('alert')).toContainText(
      'The case service is running older code than this page. Restart npm run dev, then try again.',
    );
  });
}

test('a voice proxy failure shows its restart instructions', async ({ page }) => {
  const error = 'The voice server is not running. Restart npm run dev.';
  await page.route('**/api/voice/encounters', route => route.fulfill({ status: 502, json: { error } }));
  await page.goto('/?role=student&engine=live');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.getByRole('alert')).toHaveText(error);
});

for (const { engine, endpoint, service } of [
  { engine: 'live', endpoint: '**/api/voice/encounters', service: 'voice server' },
  { engine: 'local', endpoint: '**/case-api/api/v1/sessions', service: 'case service' },
]) {
  test(`an empty gateway response identifies the ${service}`, async ({ page }) => {
    await page.route(endpoint, route => route.fulfill({ status: 500 }));
    await page.goto(`/?role=student&engine=${engine}`);
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    await expect(page.getByRole('alert')).toHaveText(`The ${service} is not running. Restart npm run dev.`);
  });
}
