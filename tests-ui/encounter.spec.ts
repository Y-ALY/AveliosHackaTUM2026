import { finishConsultation, startConsultation } from './helpers/studentFlow';
import { test, expect } from '@playwright/test';

test('one case remains shared through interview, examination, plan and export', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.locator('.scene-line').getByText('Hello.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  const notes = page.getByRole('textbox', { name: 'Clinical notes', exact: true });
  await notes.fill('Wrist pain after a fall.');
  await page.getByRole('button', { name: 'Close notes' }).click();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await expect(page.getByText('Wrist pain after a fall', { exact: true })).toHaveCount(0);
  await question.fill('How are you doing today?');
  await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled({ timeout: 15000 });
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText("Been better, honestly. Thanks for asking.");
  await question.fill('What brings you in today?');
  await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled({ timeout: 15000 });
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('My wrist hurts.');
  await question.fill('When did it start?');
  await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled({ timeout: 15000 });
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('yesterday');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Body areas' })).toBeVisible();
  await expect(page.getByRole('group', { name: /full body view of Nora/ })).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByText('Loading patient…')).toHaveCount(0);
  const canvas = page.locator('.exam-model-panel canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height * .4 } });
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('0');
  await page.getByRole('button', { name: 'Palpate here' }).click();
  await expect(page.getByRole('img', { name: 'Finding 1: midline torso' })).toBeVisible();
  await page.getByRole('button', { name: /^View exam findings/ }).click();
  await expect(page.locator('.findings-list article')).toHaveCount(1);
  await expect(page.locator('.findings-list article')).toContainText('torso');
  await page.getByRole('button', { name: 'Add to notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/torso/);
  await page.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Clinical summary' }).fill('Right wrist pain following a fall.');
  const explanation = 'I think your wrist may be injured. We will arrange an X-ray.';
  const message = page.getByRole('textbox', { name: 'Explain your diagnosis and next steps' });
  await message.fill(explanation);
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Student differential for review.');
  await expect(message).toHaveValue(explanation);
  const reply = page.waitForResponse(res => res.url().endsWith('/utterances') && res.ok());
  await message.press('Enter');
  await expect(page.locator('.plan-patient-reply')).toHaveText((await (await reply).json()).reply.text);
  await page.getByRole('textbox', { name: 'Proposed investigations' }).fill('Discuss appropriate imaging with supervisor.');
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Explain next steps and arrange review.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('4/4 fields filled');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Student differential for review.');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my session (JSON)' }).click();
  const download = await downloadPromise;
  const stream = (await download.createReadStream())!;
  let text = ''; for await (const chunk of stream) text += chunk;
  const saved = JSON.parse(text);
  expect(saved.session.case.id).toBe('wrist-fall');
  expect(saved.session.history.map((turn: { kind: string }) => turn.kind)).toEqual(['dialogue', 'dialogue', 'dialogue', 'exam', 'dialogue']);
  expect(saved.session.history.at(-1).student_text).toBe(explanation);
  expect(saved.transcript.some((line: { text: string }) => line.text === explanation)).toBe(true);
  expect(saved.notes).toContain('torso');
  expect(saved.plan.summary).toContain('Right wrist');
  expect(errors).toEqual([]);
});

test('mock fallback, themes, notes, and fullscreen controls remain available', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?role=student&engine=mock');
  await page.locator('header.scene-toolbar').getByRole('button', { name: 'Switch to dark mode', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill('Saved fallback notes');
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue('Saved fallback notes');
  await page.getByRole('button', { name: 'Open clinical notes fullscreen' }).click();
  await expect(page.getByRole('button', { name: 'Exit clinical notes fullscreen' })).toBeVisible();
  await page.getByRole('button', { name: 'Exit clinical notes fullscreen' }).click();
  await page.getByRole('button', { name: 'Close notes' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.');
});

test('Talk opens at the face camera and shares the clinic room with Exam', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const room = page.waitForResponse(response => response.url().includes('daylight-room.webp'));
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  expect((await room).ok()).toBe(true);
  await startConsultation(page);
  const stage = page.locator('.portrait-stage');
  await expect(stage.locator('.patient-model')).toHaveCSS('animation-name', 'patient-arrive');
  await expect(page.getByRole('img', { name: /face view of Nora Weber/ })).toBeVisible();
  await expect(page.locator('.scene-shell')).toHaveCSS('background-image', /daylight-room/, { pseudo: 'before' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(stage.locator('.patient-model')).toHaveCSS('animation-duration', '0s');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(page.getByRole('group', { name: /full body view of Nora Weber/ })).toBeVisible();
  await expect(page.locator('.scene-shell')).toHaveCSS('background-image', /daylight-room/, { pseudo: 'before' });
});

test('debrief gives one next step and prints a compact summary', async ({ page }, testInfo) => {
  await page.route('**/api/trust', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.', { timeout: 20000 });
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const acknowledgment = "You're worried about lifting trays at work. Did I get that right?";
  const translation = 'The scaphoid, a small bone by your thumb, may be broken.';
  for (const text of ['What have you had trouble with?', acknowledgment, translation, 'Any paraesthesia distal to the injury?', "Why didn't you come in yesterday?", 'Where does it hurt?']) {
    await question.fill(text);
    await question.press('Enter');
    await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
    const log = page.getByRole('dialog', { name: 'Transcript', exact: true });
    await expect(log.locator('.transcript-line.student').last()).toContainText(text.slice(0, 12));
    await expect(log.locator('.transcript-line').last()).toHaveClass(/patient/);
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  const practice = page.getByRole('region', { name: 'Next practice' });
  await expect(practice).toContainText('Try asking');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Key history');
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Transcript', exact: true })).toBeHidden();
  await page.getByText('View transcript', { exact: true }).click();
  const transcript = page.getByRole('region', { name: 'Transcript', exact: true });
  await expect(transcript.locator('p').filter({ hasText: acknowledgment })).toContainText('You named the patient’s concern');
  await expect(transcript.locator('p').filter({ hasText: translation })).not.toContainText('Possible jargon');
  await expect(transcript.locator('p').filter({ hasText: 'Any paraesthesia distal' })).toContainText('Try explaining “paraesthesia”, “distal”');
  await expect(transcript.getByText(/Patient audio was still playing/)).toHaveCount(0);
  const diagnosis = page.getByText('No diagnosis submitted.', { exact: true });
  await expect(diagnosis).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.scene-bar')).toBeHidden();
  await expect(diagnosis).toBeVisible();
  await expect(practice).toBeVisible();
  await page.pdf({ path: testInfo.outputPath('debrief.pdf'), format: 'A4', printBackground: true });
});

test('the report shows a recorded finding while debrief and evaluation requests are pending', async ({ page }, testInfo) => {
  await page.goto('/student?engine=local&patient=wrist-fall');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const snapshot = page.waitForResponse(async response => response.ok() && /\/sessions\/[^/]+$/.test(response.url()) &&
    response.request().method() === 'GET' && (await response.json()).history.some((turn: { finding?: string }) => turn.finding === 'Focal tenderness to palpation'));
  await page.getByRole('button', { name: 'Palpate the right wrist' }).click();
  await snapshot;

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/sessions/*/debrief', async route => { await gate; await route.continue(); });
  await page.route('**/sessions/*/evaluation', async route => {
    await gate;
    await route.fulfill({ json: { cues_analysis: [], jargon_flags: [], ice_coverage: {
      ideas: { covered: false, quote: null }, concerns: { covered: false, quote: null }, expectations: { covered: false, quote: null },
    } } });
  });
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('button', { name: 'Finish consultation', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Finish consultation?' });
  const debriefRequested = page.waitForRequest('**/sessions/*/debrief');
  const evaluationRequested = page.waitForRequest('**/sessions/*/evaluation');
  const started = performance.now();
  try {
    await confirmation.getByRole('button', { name: 'Finish consultation and view report card' }).click();
    const exams = page.getByRole('region', { name: 'Exam actions' });
    await expect(page.getByRole('region', { name: 'Recorded exam' })).toContainText('Focal tenderness to palpation');
    const firstEvidenceMs = Math.round(performance.now() - started);
    testInfo.annotations.push({ type: 'finish-to-first-evidence', description: `${firstEvidenceMs} ms` });
    console.log(`Finish to first recorded finding with both report responses withheld: ${firstEvidenceMs} ms`);
    await Promise.all([debriefRequested, evaluationRequested]);
    await expect(exams).not.toContainText('Key exams not performed');
  } finally {
    release();
  }
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Suspected scaphoid fracture');
  await expect(page.getByRole('region', { name: 'ICE framework tracker' })).toBeVisible();
});

test('printing puts the teaching card first and includes the folded rubric when the transcript is open', async ({ page }, testInfo) => {
  await page.goto('/?debrief=fixture');
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  await page.getByText('View transcript', { exact: true }).click();
  const transcript = page.getByRole('region', { name: 'Transcript' });
  await expect(transcript).toContainText('Reply interrupted.');
  await expect(transcript.locator('p').filter({ hasText: 'get it checked last night' })).toContainText('Try explaining “paresthesia”');
  await expect(transcript.getByText(/Patient audio was still playing|You named the patient’s concern/)).toHaveCount(0);
  await expect(transcript).not.toContainText('500-milligram');
  await page.emulateMedia({ media: 'print' });
  await expect(transcript).toBeHidden();
  await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible();
  await expect(page.getByText('What will I try next time?')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Written plan' }).getByText(/if first film is normal/)).toBeVisible();
  const pdf = await page.pdf({ path: testInfo.outputPath('sample-card.pdf'), format: 'A4', printBackground: true });
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
  await page.emulateMedia({ media: 'screen' });
  await expect(transcript).toBeVisible();
});

test('an unexamined ankle case distinguishes a filled plan from an evidenced plan', async ({ page }) => {
  await page.goto('/student?engine=local&patient=ankle-twist');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  for (const field of ['Clinical summary', 'Working diagnosis & alternatives', 'Proposed investigations', 'Management & safety-netting']) {
    await page.getByRole('textbox', { name: field, exact: true }).fill('To discuss.');
  }
  await finishConsultation(page);
  await expect(page.getByRole('region', { name: 'Next practice' })).toContainText('Can you walk me through exactly how it happened?');
  await expect(page.getByRole('region', { name: 'What worked' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Exam actions' }).locator('summary')).toContainText('No exam recorded');
  const plan = page.getByRole('region', { name: 'Written plan' });
  await expect(plan.locator('summary')).toContainText('4/4 fields filled · 0/9 rubric points');
  await plan.locator('summary').click();
  await expect(plan.getByRole('listitem').filter({ hasText: 'Names a suspected lateral ankle sprain' })).toContainText('0/2 pts');
});

test('a mock debrief shows empty states without flags', async ({ page }) => {
  await page.goto('/?role=student&engine=mock');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill('Yesterday evening. It hurt right away.');
  await page.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('No diagnosis submitted.');
  await expect(page.getByRole('region', { name: 'Exam actions' })).toHaveCount(0);
  await expect(page.getByText('Case feedback is unavailable for this consultation.')).toHaveCount(0);
});

test('a case service with history only leaves the fact comparison empty', async ({ page }) => {
  await page.route('**/sessions/*/debrief', route => route.fulfill({ status: 404, json: { detail: 'Not Found' } }));
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await expect(page.getByText('Case feedback is unavailable for this consultation.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary' })).not.toContainText('Key history');
  await expect(page.getByRole('region', { name: 'Next practice' })).toHaveCount(0);
});

test('exam camera zooms to the clicked spot and eases back', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.', { timeout: 20000 });
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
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
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('0');
  await page.getByRole('button', { name: 'Palpate here' }).click();
  await page.getByRole('button', { name: /^View exam findings/ }).click();
  await expect(page.locator('.findings-list article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Close exam findings' }).click();
  await page.waitForTimeout(2800);
  const pin = page.getByRole('img', { name: 'Finding 1: midline torso' });
  const left = (await pin.boundingBox())!.x;
  await page.getByRole('group', { name: /full body view/ }).press('ArrowRight');
  await expect.poll(async () => (await pin.boundingBox())?.x).not.toBe(left);
  await canvas.screenshot({ path: 'test-results/exam-returned.png' });
});

test('case-text review keeps the unanswered question and student diagnosis with the encounter', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.locator('.transcript-line.patient').first()).toContainText('Hello.', { timeout: 20000 });
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const req = page.waitForRequest(request => request.url().endsWith('/utterances'));
  await question.fill('Blood type?');
  await question.press('Enter');
  expect((await req).postDataJSON()).toMatchObject({ text: 'Blood type?', trust_score: 50 });
  await expect(page.locator('.transcript-line.patient').last()).toContainText('Honestly, no idea.');
  await expect(page.getByText(/internal simulator metric/i)).not.toBeVisible();

  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const submitted = 'Uncertain wrist injury — I would discuss imaging.';
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill(submitted);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await page.getByText('View transcript', { exact: true }).click();
  await expect(page.getByText(/Suspected scaphoid fracture following acute trauma/).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary' }).getByText(submitted, { exact: true })).toBeVisible();
  await expect(page.locator('main')).toContainText(/blood type/i);
});
