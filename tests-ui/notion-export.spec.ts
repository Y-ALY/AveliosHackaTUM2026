import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

test('a student connects Notion and explicitly exports only the reviewed chart text to a private page', async ({ page, context, playwright }) => {
  await page.goto('/student?engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Open settings' }).click();
  // Intercept the local form POST so Chromium never follows the redirect to a real workspace.
  let authorization = '';
  await context.route('**/api/notion/connect', async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    expect(response.status(), await response.text()).toBe(303);
    authorization = response.headers().location;
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Notion consent</title>' });
  });
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: /Connect Notion/ }).click();
  const consent = await popup;
  await expect(consent).toHaveTitle('Notion consent');
  expect(new URL(authorization).origin).toBe('https://mcp.notion.com');
  const params = new URL(authorization).searchParams;
  expect(params.get('code_challenge_method')).toBe('S256');
  const callback = new URL(params.get('redirect_uri')!);
  callback.search = new URLSearchParams({ state: params.get('state')!, code: params.get('code_challenge')!, iss: 'https://mcp.notion.com' }).toString();
  const otherBrowser = await playwright.request.newContext();
  expect((await otherBrowser.get(callback.href)).status()).toBe(400);
  await otherBrowser.dispose();
  await consent.goto(callback.href);
  await expect(consent.locator('body')).toContainText('Notion connected.');
  expect((await consent.request.get(callback.href)).status()).toBe(400);
  await consent.close();
  await page.bringToFront();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await startConsultation(page);
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  const send = page.getByRole('button', { name: 'Export reviewed notes' });
  await expect(send).toBeDisabled();
  const chart = page.getByLabel('Clinical notes', { exact: true });
  await chart.fill('Student reviewed this note.');
  await page.route('**/api/student-tools/notes', route => route.fulfill({ json: { points: [{ text: 'Unapproved AI suggestion.', sources: [1] }] } }));
  await page.getByRole('button', { name: 'Draft from discussion' }).click();
  await expect(page.getByLabel('Review draft')).toHaveValue('Unapproved AI suggestion.');
  const exported = page.waitForRequest('**/api/notion/export');
  await send.click();
  expect((await exported).postDataJSON()).toEqual({ notes: 'Student reviewed this note.' });
  await expect(page.getByRole('link', { name: 'Open exported page' })).toHaveAttribute('href', 'https://www.notion.so/12345678000040008000000000000001');
  await expect(send).toBeDisabled();
  await page.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.getByRole('button', { name: 'Disconnect Notion' }).click();
  await expect(page.getByText('Disconnected from Notion.')).toBeVisible();
  expect((await page.request.post('/api/notion/export', { data: { notes: 'Private' } })).status()).toBe(401);
});

test('declining consent leaves the chart intact and the student can reconnect', async ({ page, context }) => {
  await page.goto('/student?engine=local&patient=wrist-fall');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  const chart = page.getByLabel('Clinical notes', { exact: true });
  await chart.fill('Keep my notes here.');
  let callback = '';
  await context.route('**/api/notion/connect', async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const params = new URL(response.headers().location).searchParams;
    const url = new URL(params.get('redirect_uri')!);
    url.search = new URLSearchParams({ state: params.get('state')!, error: 'access_denied' }).toString();
    callback = url.href;
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Notion consent</title>' });
  });
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: /Connect Notion/ }).click();
  const consent = await popup;
  await expect(consent).toHaveTitle('Notion consent');
  await consent.goto(callback);
  await expect(consent.locator('body')).toContainText('Notion was not connected.');
  await consent.close();
  await page.reload();
  await expect(chart).toHaveValue('Keep my notes here.');
  await expect(page.getByRole('button', { name: /Connect Notion/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Export reviewed notes' })).toHaveCount(0);
});
