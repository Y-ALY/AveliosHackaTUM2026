import { exportSession } from './helpers/studentFlow';
import { finishConsultation } from './helpers/studentFlow';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const draft = 'Topical NSAID gel, student-entered dose and schedule';
const signed = `Prescription: ${draft}`;

test.use({ timezoneId: 'UTC' });

async function begin(page: Page) {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.getByRole('button', { name: 'Hello.', exact: true })).toBeVisible({ timeout: 20000 });
}

test('the diagnostic comparison reaches the teacher rubric and the student’s written review', async ({ page }) => {
  const student = `Reasoning Student ${Date.now()}`;
  const diagnosis = 'Possible scaphoid fracture.';
  const comparison = 'Snuffbox tenderness favors fracture over a sprain.';
  const answer = `${diagnosis}\n${comparison}`;
  await begin(page);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const differential = page.getByRole('textbox', { name: 'Working diagnosis & alternatives' });
  await expect(differential).toHaveAccessibleDescription(/alternative.*finding/i);
  await differential.fill(diagnosis);
  const form = page.getByRole('form', { name: 'Add chart entry' });
  await form.getByLabel('Category').selectOption('differential');
  const entry = form.getByLabel('Entry', { exact: true });
  await expect(entry).toHaveAccessibleDescription(/alternative.*finding/i);
  await entry.fill(comparison);
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(differential).toHaveValue(answer);
  await finishConsultation(page);
  const summary = page.getByRole('region', { name: 'Summary' });
  await expect(summary).toContainText('1/4 sections completed');
  await expect(summary).toContainText(comparison);

  const download = await exportSession(page);
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported.plan.differential).toBe(answer);
  await page.getByLabel('Student name or demo ID').fill(student);
  await page.getByRole('button', { name: 'Submit for teacher review' }).click();
  await expect(page.getByText('Consultation submitted for teacher review.')).toBeVisible();
  await page.goto('/?role=teacher&engine=local');
  await page.getByRole('button', { name: `Open review of ${student}, Nora Weber` }).click();
  const rubric = page.getByRole('row').filter({ has: page.getByRole('group', { name: 'Clinical reasoning' }) });
  await rubric.getByText('View submitted diagnosis').click();
  await expect(rubric.getByText(answer)).toBeVisible();
  await expect(rubric.getByRole('radio', { checked: true })).toHaveCount(0);
  await rubric.getByRole('radio', { name: '4 Good' }).check();
  await page.getByRole('button', { name: 'Send to student' }).click();
  await expect(page.getByRole('button', { name: /Copy student link/ })).toBeVisible();
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'My reviews' }).click();
  await page.getByRole('link', { name: /Wrist pain after a fall/ }).click();
  await expect(page.getByRole('region', { name: 'Your written work' })).toContainText(comparison);
  const pdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  const pdfPath = await (await pdf).path();
  expect(await readFile(pdfPath!, 'latin1')).toContain(comparison);
});

test('signing records exactly the typed prescription in Management and the exported plan', async ({ page }) => {
  await begin(page);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('tab', { name: 'E-prescription' }).click();
  await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(draft);
  const sign = page.getByRole('button', { name: 'Sign prescription' });
  await sign.click();
  await expect(sign).toBeDisabled();
  await page.getByRole('tab', { name: 'Chart entries' }).click();
  await expect(page.getByRole('textbox', { name: 'Management & safety-netting' })).toHaveValue(signed);

  const download = exportSession(page);
  const path = await (await download).path();
  const saved = JSON.parse(await readFile(path!, 'utf8'));
  expect(saved.plan.management).toBe(signed);
});

test('the chart dates measured exams, signed prescriptions and selected medications', async ({ page }) => {
  await begin(page);
  await page.clock.setFixedTime(new Date('2026-11-28T09:14:00Z'));
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  await page.getByRole('button', { name: 'Measure blood pressure' }).click();
  await expect(page.locator('.exam-vitals')).toContainText('118/76 mmHg');

  await page.clock.setFixedTime(new Date('2026-11-28T09:20:00Z'));
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const chart = page.getByRole('region', { name: 'Chart entries' });
  const exams = chart.getByRole('article').filter({ has: page.getByText('Exam findings', { exact: true }) });
  await expect(exams).toHaveCount(1);
  await expect(exams).toContainText('Today, 09:14');
  await expect(exams).toContainText('Blood pressure: 118/76 mmHg');
  await expect(exams).toContainText('left arm');

  await page.getByRole('tab', { name: 'E-prescription' }).click();
  const form = page.getByRole('region', { name: 'E-prescription' });
  const sign = form.getByRole('button', { name: 'Sign prescription' });
  await expect(sign).toBeDisabled();
  await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(draft);
  await sign.click();
  const medications = chart.getByRole('article').filter({ has: page.getByText('Medication', { exact: true }) });
  const entered = medications.filter({ hasText: draft });
  await page.getByRole('tab', { name: 'Chart entries' }).click();
  await expect(entered).toContainText('Today, 09:20');
  await page.getByRole('tab', { name: 'E-prescription' }).click();

  await page.clock.setFixedTime(new Date('2026-11-28T09:24:00Z'));
  const pick = form.getByRole('combobox', { name: 'Medication', exact: true });
  await expect(pick).toBeVisible();
  const add = form.getByRole('button', { name: 'Add medication' });
  await expect(add).toBeDisabled();
  expect(await pick.evaluate((input: HTMLInputElement) => Array.from(input.list!.options, option => option.value))).toContain('Ibuprofen (NSAID)');
  await pick.fill('ibuprofen (nsaid)');
  await add.click();
  await pick.fill('  Student-entered medication  ');
  await pick.press('Enter');
  await expect(pick).toHaveValue('');
  await page.getByRole('tab', { name: 'Chart entries' }).click();
  await expect(medications).toHaveCount(3);
  await expect(medications.filter({ hasText: 'Ibuprofen (NSAID)' })).toContainText('Today, 09:24');
  await expect(entered).toContainText('Today, 09:20');
  const management = chart.getByRole('textbox', { name: 'Management & safety-netting' });
  await expect(management).toHaveValue(signed + '\nMedication: Ibuprofen (NSAID).\nMedication: Student-entered medication.');
  await management.fill(signed);
  await expect(medications).toHaveCount(1);
});

test('referral and follow-up are separate forms that write the existing booking lines', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Radiology (wrist X-ray)');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Urgent');
  await page.getByRole('button', { name: 'Send referral' }).click();
  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Fracture clinic');
  await page.getByRole('combobox', { name: 'Interval' }).selectOption('within 1 week');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await page.getByRole('tab', { name: 'Chart entries' }).click();
  await expect(management).toHaveValue(/Referral booked: Radiology \(wrist X-ray\), today\./);
  await expect(management).toHaveValue(/Referral booked: Fracture clinic, within 1 week\./);
  await expect(page.locator('.plan-referrals')).toContainText('Radiology (wrist X-ray) · today');
  await expect(page.locator('.plan-appointment')).toContainText('Fracture clinic · within 1 week');
  await expect(page.getByRole('combobox', { name: 'Refer to' }).locator('option', { hasText: 'No follow-up needed' })).toHaveCount(0);
});

test('a referral and the follow-up decision stay independent in both orders', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Radiology (wrist X-ray)');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Urgent');
  await page.getByRole('button', { name: 'Send referral' }).click();
  await expect(page.locator('.plan-appointment')).not.toContainText('Simulated appointment');
  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('No follow-up needed');
  await page.getByRole('button', { name: 'Record decision' }).click();
  await page.getByRole('tab', { name: 'Chart entries' }).click();
  await expect(management).toHaveValue(/Referral booked: Radiology \(wrist X-ray\), today\.\nFollow-up decision: No follow-up needed\./);
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Hand clinic');
  await expect(page.getByRole('button', { name: 'Send referral' })).toBeEnabled();

  await management.fill('');
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Fracture clinic');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Urgent');
  await page.getByRole('button', { name: 'Send referral' }).click();
  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Fracture clinic');
  await page.getByRole('combobox', { name: 'Interval' }).selectOption('within 6 weeks');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  await page.getByRole('tab', { name: 'Chart entries' }).click();
  await expect(management).toHaveValue(/Referral booked: Fracture clinic, today\.\nReferral booked: Fracture clinic, within 6 weeks\./);
  await expect(page.locator('.plan-appointment')).toContainText('Fracture clinic · within 6 weeks');
  await expect(page.locator('.plan-referrals')).toContainText('Fracture clinic · today');
});

test('hand edits keep referral identity honest', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Fracture clinic');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Urgent');
  await page.getByRole('button', { name: 'Send referral' }).click();
  await management.fill('Referral booked: Fracture clinic, routine.');
  await expect(page.locator('.plan-referrals')).toContainText('Fracture clinic · routine');
  await expect(page.locator('.plan-appointment')).not.toContainText('Fracture clinic');

  await management.fill('');
  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Fracture clinic');
  await page.getByRole('combobox', { name: 'Interval' }).selectOption('today');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  await expect(page.locator('.plan-appointment')).toContainText('Fracture clinic · today');
  await expect(page.locator('.plan-referrals')).not.toContainText('Fracture clinic');
});

test('the debrief lists every booked timing for a service in plan order', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=ankle-twist');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toBeVisible();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Physiotherapy');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Routine');
  await page.getByRole('button', { name: 'Send referral' }).click();
  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Physiotherapy');
  await page.getByRole('combobox', { name: 'Interval' }).selectOption('within 1 week');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Booked Physiotherapy (routine; within 1 week)');
});

test('typing a new referral timing key by key keeps it a referral, and the export records each kind', async ({ page }, testInfo) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('combobox', { name: 'Refer to' }).selectOption('Radiology (wrist X-ray)');
  await page.getByRole('combobox', { name: 'Priority' }).selectOption('Urgent');
  await page.getByRole('button', { name: 'Send referral' }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await management.focus();
  await page.keyboard.press('End');
  for (let i = 0; i < 'today.'.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('routine.');
  await expect(management).toHaveValue('Referral booked: Radiology (wrist X-ray), routine.');
  await expect(page.locator('.plan-referrals')).toContainText('Radiology (wrist X-ray) · routine');
  await expect(page.locator('.plan-appointment')).not.toContainText('Simulated appointment');

  await page.getByRole('tab', { name: 'Follow-up' }).click();
  await page.getByRole('combobox', { name: 'Follow-up clinic' }).selectOption('Fracture clinic');
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  const download = exportSession(page);
  const path = testInfo.outputPath('plan-actions.json');
  await (await download).saveAs(path);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  expect(saved.planActions).toEqual([
    { kind: 'referral', service: 'Radiology (wrist X-ray)', timing: 'routine' },
    { kind: 'follow-up', service: 'Fracture clinic', timing: 'within 1 week' },
  ]);
});

test('the prescribing discussion scores what the student explains to the patient', async ({ page }) => {
  await begin(page);
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const exam = page.waitForResponse(res => res.url().endsWith('/exams') && res.ok());
  await page.getByRole('button', { name: 'Palpate the right wrist' }).click();
  await exam;
  await page.getByRole('button', { name: 'Discuss findings and prescribe' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const chart = page.getByLabel('Working diagnosis & alternatives');
  await chart.fill('Private chart wording: neurovascular and ipsilateral.');
  const input = page.getByLabel('Explain your diagnosis and next steps');
  const say = async (words: string) => {
    await input.fill(words);
    await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled();
    const next = page.waitForResponse(res => res.url().endsWith('/utterances') && res.ok());
    await input.press('Enter');
    const turn = await (await next).json();
    await expect(page.locator('.plan-patient-reply')).toHaveText(turn.reply.text);
    return turn;
  };
  await say('Today I want to discuss the stock market and bitcoin.');
  await expect(page.locator('.plan-patient-reply')).toContainText('frustrated');
  await say('I suspect a scaphoid fracture.');
  await expect(page.locator('.plan-patient-reply')).toContainText('scaphoid');
  const plain = 'It hurt when I pressed your wrist. A small bone near your thumb might be broken. We will arrange an X-ray.';
  await say(plain);
  await say(plain);
  await expect(chart).toHaveValue('Private chart wording: neurovascular and ipsilateral.');
  await finishConsultation(page);
  const points = page.getByText('Patient explanation · 3/3 practice points', { exact: true });
  await points.click();
  await expect(page.getByText('Unrelated to this consultation.', { exact: false })).toBeVisible();
  await expect(page.getByText('Explain in everyday words: scaphoid, fracture.', { exact: false })).toBeVisible();
  const student = 'Counseling ' + Date.now();
  await page.getByLabel('Student name or demo ID').fill(student);
  await page.getByRole('button', { name: 'Submit for teacher review' }).click();
  await expect(page.getByText('Consultation submitted for teacher review.')).toBeVisible();
  await page.goto('/?role=teacher');
  await page.getByRole('button', { name: 'Open review of ' + student + ', Nora Weber' }).click();
  await expect(points).toBeVisible();
});
