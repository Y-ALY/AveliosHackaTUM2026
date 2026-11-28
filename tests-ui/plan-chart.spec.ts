import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const draft = 'Topical NSAID gel, student-entered dose and schedule';
const signed = `Prescription: ${draft}`;

test.use({ timezoneId: 'UTC' });

test.beforeEach(async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('right wrist');
});

test('signing records exactly the typed prescription in Management and the exported plan', async ({ page }) => {
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(draft);
  const sign = page.getByRole('button', { name: 'Sign prescription' });
  await sign.click();
  await expect(page.getByRole('textbox', { name: 'Management & safety-netting' })).toHaveValue(signed);
  await expect(sign).toBeDisabled();

  await page.getByRole('button', { name: 'Finish and view debrief' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my session (JSON)' }).click();
  const path = await (await download).path();
  const saved = JSON.parse(await readFile(path!, 'utf8'));
  expect(saved.plan.management).toBe(signed);
});

test('the chart dates measured exams, signed prescriptions and selected medications', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-28T09:14:00Z'));
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  await page.getByRole('button', { name: 'Measure blood pressure' }).click();
  await expect(page.locator('.exam-vitals')).toContainText('118/76 mmHg');

  await page.clock.setFixedTime(new Date('2026-11-28T09:20:00Z'));
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  const chart = page.getByRole('region', { name: 'Chart entries' });
  const exams = chart.getByRole('article').filter({ has: page.getByText('Exam', { exact: true }) });
  await expect(exams).toHaveCount(1);
  await expect(exams).toContainText('Today, 09:14');
  await expect(exams).toContainText('Blood pressure: 118/76 mmHg');
  await expect(exams).toContainText('left arms');

  const form = page.getByRole('form', { name: 'E-prescription' });
  const sign = form.getByRole('button', { name: 'Sign prescription' });
  await expect(sign).toBeDisabled();
  await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(draft);
  await sign.click();
  const medications = chart.getByRole('article').filter({ has: page.getByText('Medication', { exact: true }) });
  const entered = medications.filter({ hasText: draft });
  await expect(entered).toContainText('Today, 09:20');

  await page.clock.setFixedTime(new Date('2026-11-28T09:24:00Z'));
  const pick = form.getByRole('combobox', { name: 'Medication', exact: true });
  await expect(pick).toBeVisible();
  await pick.selectOption({ label: 'Ibuprofen (NSAID)' });
  await form.getByRole('button', { name: 'Add medication' }).click();
  await expect(medications).toHaveCount(2);
  await expect(medications.filter({ hasText: 'Ibuprofen (NSAID)' })).toContainText('Today, 09:24');
  await expect(entered).toContainText('Today, 09:20');
  const management = chart.getByRole('textbox', { name: 'Management & safety-netting' });
  await expect(management).toHaveValue(signed + '\nMedication: Ibuprofen (NSAID).');
  await management.fill(signed);
  await expect(medications).toHaveCount(1);
});

test('referral and follow-up are separate forms that write the existing booking lines', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('right wrist');
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Radiology (wrist X-ray)');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Urgent');
  await page.getByRole('button', { name: 'Send referral' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Fracture clinic');
  await page.getByRole('combobox', { name: 'Interval' }).selectOption('within 1 week');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await expect(management).toHaveValue(/Referral booked: Radiology \(wrist X-ray\), today\./);
  await expect(management).toHaveValue(/Referral booked: Fracture clinic, within 1 week\./);
  await expect(page.locator('.plan-appointment')).toContainText('Radiology (wrist X-ray) · today');
  await expect(page.locator('.plan-appointment')).toContainText('Fracture clinic · within 1 week');
  await expect(page.getByRole('combobox', { name: 'Refer to' }).locator('option', { hasText: 'No follow-up needed' })).toHaveCount(0);
});
