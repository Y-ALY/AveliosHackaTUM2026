import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

test('the Settings mail button previews a temporary +1 by mouse and keyboard', async ({ page }) => {
  await page.goto('/student?engine=mock&panel=settings');
  const connector = page.getByRole('region', { name: 'Notion' });
  const mail = connector.getByRole('button', { name: 'Preview mail notification' });
  const badge = connector.getByText('+1', { exact: true });
  await mail.click();
  await expect(badge).toBeVisible();
  await expect(badge).toBeHidden();
  await mail.press('Enter');
  await expect(badge).toBeVisible();
  await expect(connector.getByRole('status')).toHaveText('Not connected.');
});

test('a student connects Notion and explicitly exports only the reviewed chart text to a private page', async ({ page, context, playwright }) => {
  await page.goto('/student?engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Open settings' }).click();
  const connector = page.getByRole('dialog', { name: 'Settings' }).getByRole('region', { name: 'Notion' });
  await expect(connector.getByRole('status')).toHaveText('Not connected.');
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
  await expect(connector.getByRole('status')).toContainText('Waiting for Notion');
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
  // The tabs can stay side by side without sending Cue a focus event.
  await connector.getByRole('button', { name: 'Check connection' }).click();
  await expect(connector.getByRole('status')).toHaveText('Connected in this tab.');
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
  await page.getByRole('button', { name: 'View case handoff' }).click();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect(connector.getByRole('status')).toHaveText('Connected in this tab.');
  await connector.getByRole('button', { name: 'Disconnect Notion' }).click();
  await expect(page.getByText('Disconnected from Notion.')).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: /Continue consultation/ }).click();
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await expect(chart).toHaveValue('Student reviewed this note.');
  await expect(send).toHaveCount(0);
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

  await page.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Open settings' }).click();
  const retry = context.waitForEvent('page');
  await page.getByRole('button', { name: /Connect Notion/ }).click();
  const pendingConsent = await retry;
  await expect(pendingConsent).toHaveTitle('Notion consent');
  await page.route('**/api/notion/status', route => route.fulfill({ status: 503 }));
  await page.reload();
  await expect(page.getByText('Could not check the Notion connection.')).toBeVisible();
  await page.unroute('**/api/notion/status');
  await page.getByRole('button', { name: 'Check connection' }).click();
  await page.getByRole('button', { name: 'Cancel connection' }).click();
  await expect(page.getByRole('button', { name: /Connect Notion/ })).toBeEnabled();
  await pendingConsent.goto(callback);
  await expect(pendingConsent.locator('body')).toContainText('connection request has expired');
});
