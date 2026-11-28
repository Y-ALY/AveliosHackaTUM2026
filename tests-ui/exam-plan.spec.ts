import { choosePatient } from './helpers/entry';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('the measured exam, patient response, notes and booked plan reach the review and download', async ({ page }, testInfo) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('right wrist');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  const vitals = page.locator('.exam-vitals');
  await expect(vitals.locator('dd')).toHaveCount(4);
  await expect(vitals).not.toContainText(/\d/);
  const arms = page.getByRole('button', { name: 'Arms', exact: true });
  await expect(arms).toBeEnabled();
  await arms.press('Enter');
  await page.getByRole('button', { name: 'Measure blood pressure' }).press('Enter');
  await expect(vitals).toContainText('118/76 mmHg');
  await expect(vitals).not.toContainText(/bpm|%|°C/);
  const record = page.getByRole('log', { name: 'Exam record' });
  await record.getByRole('button', { name: 'Add to notes' }).click();
  await page.getByRole('button', { name: 'Palpate the right wrist' }).click();
  await expect(record).toContainText('Focal tenderness to palpation');
  await expect(record).toContainText('Ow, right there.');
  await page.getByRole('button', { name: 'Chest', exact: true }).click();
  await page.getByRole('button', { name: 'Listen to the lungs' }).click();
  await expect(record).toContainText('Breath sounds are clear');

  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Suspected scaphoid fracture.');
  const proposal = 'Paracetamol, dose to review with supervisor';
  await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(proposal);
  await page.route('**/api/prescription-review', route => route.fulfill({ status: 503, json: { status: 'unavailable' } }));
  await page.getByRole('button', { name: 'Check prescription' }).click();
  await expect(page.getByText(/Prescription review is unavailable/)).toBeVisible();
  await page.getByRole('button', { name: 'Add prescription to plan' }).click();
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Fracture clinic');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Book appointment', exact: true })).toBeDisabled();
  await expect(page.locator('.plan-appointment')).toContainText('within 1 week');
  await page.getByRole('button', { name: /explain the plan/i }).click();
  await expect(page.locator('.plan-reactions blockquote')).toBeVisible();
  await page.getByRole('button', { name: /finish and view debrief/i }).click();
  await page.getByRole('button', { name: 'View review' }).click();
  const reviewedExams = page.getByRole('region', { name: 'Exam actions' });
  await expect(reviewedExams).toContainText('118/76 mmHg');
  await expect(reviewedExams).toContainText('1/3 key exams');
  await expect(page.getByRole('region', { name: 'Plan score' })).toContainText('Fracture clinic');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export complete session' }).click();
  const path = testInfo.outputPath('exam-plan-session.json');
  await (await download).saveAs(path);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  expect(saved.patientSessionId).toBe(saved.session.session_id);
  expect(saved.session.case.id).toBe('wrist-fall');
  expect(saved.session.history.map((turn: { action: string }) => turn.action)).toEqual(['measure_blood_pressure', 'palpation', 'lung_auscultation']);
  expect(saved.session.history[0]).toMatchObject({ vital: 'blood_pressure', finding: '118/76 mmHg' });
  expect(saved.notes).toContain('118/76 mmHg');
  expect(saved.plan.differential).toBe('Suspected scaphoid fracture.');
  expect(saved.plan.management).toContain(proposal);
  expect(saved.plan.management).toContain('Referral booked: Fracture clinic, within 1 week.');
  expect(saved.plan.management).not.toContain('unavailable');
  expect(saved.log.filter((event: { text: string }) => event.text.startsWith('Plan explained (scripted):'))).toHaveLength(1);
  await testInfo.attach('Exported case-text encounter', { path, contentType: 'application/json' });

  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.locator('.plan-reactions blockquote')).toBeVisible();
});

test('the diagnosis form appends a coded line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 810 });
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('right wrist');
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish and view debrief' })).toBeInViewport({ ratio: 1 });
  const differential = page.getByRole('textbox', { name: 'Working diagnosis & alternatives' });
  await differential.fill('Wrist injury');
  const add = page.getByRole('button', { name: 'Add to diagnosis' });
  await expect(add).toBeDisabled();
  await page.getByRole('textbox', { name: 'ICD-10-GM code' }).fill('S62.0');
  await page.getByRole('combobox', { name: 'Certainty' }).selectOption('Suspected');
  await page.getByRole('combobox', { name: 'Side' }).selectOption('Right');
  await add.click();
  await expect(differential).toHaveValue('Wrist injury\nS62.0 · Suspected · Right');
});

for (const [caseId, name, pulse] of [['ankle-twist', 'Lena Ortiz · 24', '82 bpm'], ['shoulder-overhead', 'Sam Idris · 42', '72 bpm']]) {
  test(`${caseId} shows its own radial pulse only after measurement`, async ({ page }) => {
    await page.goto('/?engine=local');
    await choosePatient(page, name);
    await page.getByRole('button', { name: 'Begin consultation' }).click();
    await expect(page.locator('.transcript-line.patient').first()).toBeVisible();
    await page.getByRole('button', { name: 'Examine', exact: true }).click();
    const vitals = page.locator('.exam-vitals');
    await expect(vitals).not.toContainText(/\d/);
    await page.getByRole('button', { name: 'Arms', exact: true }).click();
    await page.getByRole('button', { name: 'Count the radial pulse' }).click();
    await expect(vitals).toContainText(pulse);
    await expect(vitals).not.toContainText(/mmHg|%|°C/);
  });
}
