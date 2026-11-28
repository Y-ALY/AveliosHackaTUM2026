import { test, expect } from '@playwright/test';

test('one case remains shared through interview, examination, plan and export', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.getByText('Hello.', { exact: true })).toBeVisible();
  const notes = page.getByRole('textbox', { name: 'Clinical notes', exact: true });
  await notes.fill('Wrist pain after a fall.');
  await expect(page.getByText('Wrist pain after a fall', { exact: true })).toHaveCount(0);
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('How are you doing today?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText("I'm doing all right, thanks.");
  await question.fill('What brings you in today?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('My wrist hurts.');
  await question.fill('When did it start?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('yesterday');
  await page.getByRole('button', { name: /02.*Exam/ }).click();
  await expect(page.getByRole('heading', { name: 'Examine Nora Weber.' })).toBeVisible();

  await expect(page.getByRole('group', { name: /full body view/ })).toHaveAttribute('aria-busy', 'false');
  const canvas = page.locator('.exam-model-panel canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height * .4 } });
  await expect(page.getByText('Selected spot: torso')).toBeVisible();
  await expect(page.locator('.findings-list article')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('palpation');
  await canvas.click({ position: { x: box.width / 2, y: box.height * .4 } });
  await expect(page.locator('.findings-list article')).toHaveCount(1);
  await expect(page.locator('.findings-list article')).toContainText('torso');
  await page.getByRole('button', { name: 'Add to notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/torso/);
  await page.getByRole('button', { name: /03.*Plan/ }).click();
  await page.getByRole('textbox', { name: 'Clinical summary' }).fill('Right wrist pain following a fall.');
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Student differential for review.');
  await page.getByRole('textbox', { name: 'Proposed investigations' }).fill('Discuss appropriate imaging with supervisor.');
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await management.fill('Explain next steps and arrange review.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(management).toHaveValue(/Medication:.*Referral booked:/s);
  await page.getByRole('button', { name: 'Explain the plan', exact: true }).click();
  await expect(page.locator('.plan-reactions blockquote').first()).toBeVisible();
  await page.getByRole('button', { name: /04.*Debrief/ }).click();
  await page.getByRole('button', { name: 'View review' }).click();
  await expect(page.locator('.debrief-stats')).toContainText('4/4');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export complete session' }).click();
  const download = await downloadPromise;
  const stream = (await download.createReadStream())!;
  let text = ''; for await (const chunk of stream) text += chunk;
  const saved = JSON.parse(text);
  expect(saved.session.case.id).toBe('wrist-fall');
  expect(saved.session.history.map((turn: { kind: string }) => turn.kind)).toEqual(['dialogue', 'dialogue', 'dialogue', 'exam']);
  expect(saved.notes).toContain('torso');
  expect(saved.plan.summary).toContain('Right wrist');
  expect(errors).toEqual([]);
});

test('mock fallback, themes, notes, and fullscreen controls remain available', async ({ page }) => {
  await page.goto('/?engine=mock');
  await page.getByRole('button', { name: 'Dark mode', exact: true }).click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill('Saved fallback notes');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue('Saved fallback notes');
  await page.getByRole('button', { name: 'Open clinical notes fullscreen' }).click();
  await expect(page.getByRole('button', { name: 'Exit clinical notes fullscreen' })).toBeVisible();
  await page.getByRole('button', { name: 'Exit clinical notes fullscreen' }).click();
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.');
});

test('patient walks in with a full-body view, then settles on the face', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  const stage = page.locator('.portrait-stage');
  await expect(stage).toHaveClass(/walk-in/);
  await expect(page.getByRole('img', { name: /full body view of Nora Weber/ }).or(page.getByRole('group', { name: /full body view of Nora Weber/ }))).toBeVisible();
  await page.waitForTimeout(700);
  await stage.screenshot({ path: 'test-results/walk-in-body.png' });
  await expect(stage).not.toHaveClass(/walk-in/, { timeout: 6000 });
  await expect(page.getByRole('img', { name: /face view of Nora Weber/ })).toBeVisible();
  await page.waitForTimeout(800);
  await stage.screenshot({ path: 'test-results/walk-in-face.png' });
});

test('debrief scores communication, suggests missed questions and prints to PDF', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  for (const text of ['Any paraesthesia distal to the injury?', 'Why didn\'t you come in yesterday?', 'What happened?']) {
    await question.fill(text);
    await question.press('Enter');
    await expect(page.locator('.transcript-line.student').last()).toContainText(text.slice(0, 12));
    await expect(page.locator('.transcript-line').last()).toHaveClass(/patient/);
  }
  await page.getByRole('button', { name: /04.*Debrief/ }).click();
  await page.getByRole('button', { name: 'View review' }).click();
  const comm = page.locator('section[aria-labelledby="debrief-communication-title"]');
  await expect(comm.getByRole('heading', { name: 'How you asked' })).toBeVisible();
  await expect(comm).toContainText('paraesthesia');
  await expect(comm).toContainText('Lines to rephrase');
  await expect(page.locator('.debrief-ask').first()).toContainText('Try asking:');
  const diagnosis = page.getByText('No diagnosis submitted.', { exact: true });
  await expect(diagnosis).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save as PDF' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide review' }).click();
  await expect(diagnosis).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(diagnosis).toBeVisible();
  await expect(comm).toBeVisible();
  await expect(page.locator('.debrief-print-meta')).toBeVisible();
  await page.pdf({ path: 'test-results/debrief.pdf', format: 'A4', printBackground: true });
});

test('exam camera zooms to the clicked spot and eases back', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.');
  await page.getByRole('button', { name: /02.*Exam/ }).click();
  const canvas = page.locator('.exam-model-panel canvas');
  await expect(canvas).toBeVisible();
  await expect(page.locator('.exam-model-panel .patient-model-message')).toHaveCount(0);
  await page.waitForTimeout(300);
  const before = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height * .4 } });
  await page.waitForTimeout(900);
  const zoomed = await canvas.screenshot({ path: 'test-results/exam-zoomed.png' });
  expect(zoomed.equals(before)).toBe(false);
  await expect(page.locator('.findings-list article')).toHaveCount(0);
  await expect(page.getByText('Selected spot: torso')).toBeVisible();
  await page.waitForTimeout(2800);
  await canvas.screenshot({ path: 'test-results/exam-returned.png' });
});

test('case-text review keeps the unanswered question and student diagnosis with the encounter', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const req = page.waitForRequest(request => request.url().endsWith('/utterances'));
  await question.fill('Blood type?');
  await question.press('Enter');
  expect((await req).postDataJSON()).toMatchObject({ text: 'Blood type?', trust_score: 50 });
  await expect(page.locator('.transcript-line.patient').last()).toContainText('couldn\'t tell you off the top of my head');
  await expect(page.getByText(/internal simulator metric/i)).not.toBeVisible();

  await page.getByRole('button', { name: /03.*Plan/ }).click();
  const submitted = 'Uncertain wrist injury — I would discuss imaging.';
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill(submitted);
  await page.getByRole('button', { name: /04.*Debrief/ }).click();
  await expect(page.getByText(/Suspected scaphoid fracture following acute trauma/).first()).toBeVisible();
  await page.getByRole('button', { name: /view review/i }).click();
  await expect(page.getByText(submitted, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/asked, not confirmed/i).first()).toBeVisible();
  await expect(page.locator('main')).toContainText(/blood type/i);
});
