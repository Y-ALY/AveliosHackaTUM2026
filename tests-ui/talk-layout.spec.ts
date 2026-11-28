import { expect, test } from '@playwright/test';

test('Talk keeps the scene visible while the transcript can be quoted into notes', async ({ page }) => {
  await page.goto('/?engine=local');
  const notes = page.getByRole('button', { name: 'Notes', exact: true });
  const log = page.getByRole('button', { name: 'Log', exact: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.locator('.scene-line')).toContainText('my right wrist');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('Could you tell me more?');
  await log.click();
  const history = page.getByRole('dialog', { name: 'Log' });
  await history.getByRole('button', { name: /I fell yesterday/ }).click();
  await expect(history.getByRole('status')).toContainText('Quote added to notes');
  await page.keyboard.press('Escape');
  await expect(log).toBeFocused();

  await notes.click();
  const notebook = page.getByRole('dialog', { name: 'Notes' });
  await expect(notebook.getByRole('textbox')).toHaveValue('Patient: “I fell yesterday and my right wrist still hurts.”');
  await notebook.getByRole('button', { name: 'Close Notes' }).click();
  await expect(notes).toBeFocused();
  await expect(question).toHaveValue('Could you tell me more?');
});
