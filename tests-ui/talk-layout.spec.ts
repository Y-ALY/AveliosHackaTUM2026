import { expect, test } from '@playwright/test';

test('Talk keeps the scene visible while the transcript can be quoted into notes', async ({ page }) => {
  const keyWarnings: string[] = [];
  page.on('console', message => {
    if (/same key|unique "key" prop/.test(message.text())) keyWarnings.push(message.text());
  });
  await page.goto('/?role=student&engine=local');
  const notes = page.getByRole('button', { name: 'Open notes', exact: true });
  const transcript = page.getByRole('button', { name: 'Open transcript', exact: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('my right wrist');
  await expect(page.getByRole('heading', { name: 'Nora Weber' })).toHaveCSS('font-size', '20px');
  await expect(page.getByLabel('Response delay')).toContainText('Response delay');
  await expect(page.locator('.current-utterance')).toHaveCSS('font-size', '24px');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('Could you tell me more?');
  await expect(transcript).toBeVisible();
  await transcript.click();
  const history = page.getByRole('dialog', { name: 'Transcript' });
  await expect.poll(() => history.evaluate(panel => Math.round(panel.getBoundingClientRect().right))).toBe(page.viewportSize()!.width);
  const speaker = history.locator('.transcript-line.patient .speaker').first();
  await expect(speaker).toHaveText('Patient');
  await expect(speaker).toHaveCSS('font-size', '13px');
  await history.getByRole('button', { name: /I fell yesterday/ }).click();
  await expect(history.getByRole('status')).toContainText('Quote added to notes');
  await history.getByRole('tab', { name: 'Transcript' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Notes' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Clinical notes' })).toHaveCSS('font-size', '20px');
  await expect(page.getByRole('tabpanel', { name: 'Notes' }).getByRole('textbox')).toHaveValue(/I fell yesterday/);
  await question.fill('Where does it hurt?');
  await page.getByRole('tab', { name: 'Notes' }).press('End');
  await page.keyboard.press('Escape');
  await expect(history).toHaveCount(0);

  await notes.click();
  const notebook = page.getByRole('dialog', { name: 'Notes' });
  await expect(notebook.getByRole('textbox')).toHaveValue('Patient: “I fell yesterday and my right wrist still hurts.”');
  await expect(notebook.getByRole('status')).toHaveText('Saved on this device');
  await expect(notebook.getByText('Private', { exact: true })).toHaveCount(0);
  await notebook.getByRole('button', { name: 'Close notes' }).click();
  await expect(notes).toBeFocused();
  await expect(question).toHaveValue('Where does it hurt?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await transcript.click();
  await expect(history.locator('.transcript-line.student .speaker').last()).toHaveText('You');
  expect(keyWarnings).toEqual([]);
});

test('the patient name shows when the patient is responding', async ({ page }) => {
  await page.goto('/?role=student&engine=mock');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const status = page.getByRole('region', { name: 'Interview with your patient' }).locator('.scene-nametag span');
  await expect(status).toHaveText('Responding');
  await expect(status).toHaveCSS('font-size', '13px');
  await expect(status).toHaveText('29 · Wrist pain after a fall');
});
