import { expect, test } from '@playwright/test';
import { finishConsultation, startConsultation } from './helpers/studentFlow';

const RAMBLE = Array(6).fill('So I was wondering, and please bear with me here, whether maybe the pain started').join(' ') + '?';

test('the case builder previews the trust sensitivities of the chosen personality and lets the teacher tweak starting trust', async ({ page }, testInfo) => {
  await page.goto('/?role=teacher&engine=local');
  await page.getByRole('button', { name: 'Patient case builder' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const personality = page.getByRole('combobox', { name: 'Personality', exact: true });
  const preview = page.getByRole('region', { name: 'Trust sensitivity preview' });
  await personality.selectOption({ label: 'Busy and impatient' });
  await expect(preview).toContainText('Impatient');
  await expect(preview).toContainText('Starts at 50 trust');
  await expect(preview).toContainText('−4 trust if the student rambles');
  const start = preview.getByRole('spinbutton', { name: 'Starting trust' });
  await start.fill('62');
  await expect(preview).toContainText('Starts at 62 trust');
  await personality.selectOption({ label: 'Anxious and worried' });
  await expect(preview).toContainText('Starts at 45 trust');
  await expect(preview).toContainText('uses medical jargon without explaining it');
  await expect(preview).toContainText('never changes grade deductions or practice points');
  await preview.screenshot({ path: testInfo.outputPath('builder-preview.png') });
});

test('the debrief trust card shows the patient persona and the trust its personality cost', async ({ page }, testInfo) => {
  await page.goto('/student/patients/ankle-twist?role=student&engine=local');
  await startConsultation(page);
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill(RAMBLE);
  await question.press('Enter');
  await expect(page.locator('.scene-line')).not.toHaveText('Hello.', { timeout: 20000 });
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Ankle sprain');
  await finishConsultation(page);
  const card = page.getByRole('region', { name: 'Patient trust & rapport' });
  await expect(card).toContainText('Persona: Impatient');
  await expect(card).toContainText('started at 50');
  await expect(card).toContainText('−4 trust');
  await expect(card).toContainText('Rambled for');
  await expect(card).toContainText('never changes your grade');
  await card.screenshot({ path: testInfo.outputPath('debrief-trust.png') });
});
