import { finishConsultation } from './helpers/studentFlow';
import { choosePatient } from './helpers/entry';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('the measured exam, patient response, notes and booked plan reach the review and download', async ({ page }, testInfo) => {
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toHaveText('Hello.');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  const vitals = page.locator('.exam-vitals');
  await expect(vitals.locator('dd')).toHaveText(Array(4).fill('No reading'));
  await expect(vitals).not.toContainText(/\d/);
  const arms = page.getByRole('button', { name: 'Arms', exact: true });
  await expect(arms).toBeEnabled();
  await arms.press('Enter');
  await page.getByRole('button', { name: 'Measure blood pressure' }).press('Enter');
  await expect(vitals).toContainText('118/76 mmHg');
  await expect(page.getByRole('img', { name: /^Finding / })).toHaveCount(0);
  await expect(vitals).not.toContainText(/bpm|%|°C/);
  const record = page.getByRole('log', { name: 'Exam record' });
  const findings = page.getByRole('button', { name: /^View exam findings/ });
  await findings.click();
  await record.getByRole('button', { name: 'Add to notes' }).click();
  const closeFindings = page.getByRole('button', { name: 'Close exam findings' });
  await page.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Palpate the right wrist' }).click();
  await findings.click();
  await expect(record).toContainText('Focal tenderness to palpation');
  await expect(record).toContainText('Ow, right there.');
  await closeFindings.click();
  await page.getByRole('button', { name: 'Chest', exact: true }).click();
  await page.getByRole('button', { name: 'Listen to the lungs' }).click();
  await findings.click();
  await expect(record).toContainText('Breath sounds are clear');
  await expect(page.getByLabel('Mute illustrations')).toBeChecked();
  await page.getByLabel('Mute illustrations').uncheck();
  await page.getByRole('button', { name: 'Replay breath sounds' }).click();
  await closeFindings.click();

  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Suspected scaphoid fracture.');
  const proposal = 'Paracetamol, dose to review with supervisor';
  await page.getByRole('tab', { name: 'E-prescription' }).click();
  await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(proposal);
  await page.route('**/api/prescription-review', route => route.fulfill({ status: 503, json: { status: 'unavailable' } }));
  await page.getByRole('button', { name: 'Check prescription' }).click();
  await expect(page.getByText(/Prescription review is unavailable/)).toBeVisible();
  await page.getByRole('button', { name: 'Sign prescription' }).click();
  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Fracture clinic');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Book appointment', exact: true })).toBeDisabled();
  await expect(page.locator('.plan-appointment')).toContainText('within 1 week');
  await page.getByRole('button', { name: 'Explain to the patient' }).click();
  await expect(page.locator('.plan-reactions blockquote')).toBeVisible();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await page.getByText('View review', { exact: true }).click();
  const reviewedExams = page.getByRole('region', { name: 'Exam actions' });
  await expect(reviewedExams).toContainText('118/76 mmHg');
  await expect(reviewedExams).toContainText('1/3 key exams');
  await expect(page.getByRole('region', { name: 'Plan score' })).toContainText('Fracture clinic');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my session (JSON)' }).click();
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

  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await expect(page.locator('.plan-reactions blockquote')).toBeVisible();
});

test('the diagnosis form appends a coded line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 810 });
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish consultation' })).toBeInViewport({ ratio: 1 });
  const differential = page.getByRole('textbox', { name: 'Working diagnosis & alternatives' });
  await differential.fill('Wrist injury');
  const entry = page.getByRole('form', { name: 'Add chart entry' });
  await entry.getByRole('combobox', { name: 'Category' }).selectOption('differential');
  const add = entry.getByRole('button', { name: 'Save entry' });
  await expect(add).toBeDisabled();
  await page.getByRole('textbox', { name: 'ICD-10-GM code' }).fill('S62.0');
  await page.getByRole('combobox', { name: 'Certainty' }).selectOption('Suspected');
  await page.getByRole('combobox', { name: 'Side' }).selectOption('Right');
  await add.click();
  await expect(differential).toHaveValue('Wrist injury\nS62.0 · Suspected · Right');
});

for (const [caseId, name, pulse] of [['ankle-twist', 'Lena Ortiz', '82 bpm'], ['shoulder-overhead', 'Sam Idris', '72 bpm']]) {
  test(`${caseId} shows its own radial pulse only after measurement`, async ({ page }) => {
    await page.goto('/?role=student&engine=local');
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

test('exam tiles are disabled while a request is pending', async ({ page }) => {
  let submissions = 0;
  await page.route('**/exams', async route => {
    submissions++;
    await new Promise(resolve => setTimeout(resolve, 1000));
    await route.continue();
  });
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const actions = page.getByRole('group', { name: 'arms exam actions' });
  const measure = actions.getByRole('button', { name: 'Measure blood pressure' });
  await measure.dblclick();
  await expect(measure).toBeDisabled();
  await expect(actions.getByRole('button', { name: 'Count the radial pulse' })).toBeDisabled();
  await expect(measure).toBeEnabled();
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('1');
  expect(submissions).toBe(1);
});
