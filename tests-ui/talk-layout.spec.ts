import { expect, test } from '@playwright/test';

test('Talk keeps the scene visible while the transcript can be quoted into notes', async ({ page }) => {
  await page.goto('/?engine=local');
  const notes = page.getByRole('button', { name: 'Notes', exact: true });
  const log = page.getByRole('button', { name: 'Log', exact: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('my right wrist');
  await expect(page.getByRole('heading', { name: 'Nora Weber' })).toHaveCSS('font-size', '20px');
  await expect(page.locator('.current-utterance')).toHaveCSS('font-size', '24px');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('Could you tell me more?');
  await log.click();
  const history = page.getByRole('dialog', { name: 'Log' });
  await expect.poll(() => history.evaluate(panel => Math.round(panel.getBoundingClientRect().right))).toBe(page.viewportSize()!.width);
  await history.getByRole('button', { name: /I fell yesterday/ }).click();
  await expect(history.getByRole('status')).toContainText('Quote added to notes');
  await history.getByRole('tab', { name: 'Log' }).press('ArrowLeft');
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
  await notebook.getByRole('button', { name: 'Close Notes' }).click();
  await expect(notes).toBeFocused();
  await expect(question).toHaveValue('Where does it hurt?');
});
