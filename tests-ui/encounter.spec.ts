import { test, expect } from '@playwright/test';

test('one case remains shared through interview, examination, plan and export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.getByText('I fell yesterday and my right wrist still hurts.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = page.getByRole('textbox', { name: 'Clinical notes', exact: true });
  await notes.fill('Wrist pain after a fall.');
  await page.getByRole('button', { name: 'Close Notes' }).click();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('When did it start?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('yesterday');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Examine Nora Weber.' })).toBeVisible();
  await expect(page.getByText('Loading patient…')).toHaveCount(0);
  const canvas = page.locator('.exam-model-panel canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height * .4 } });
  await expect(page.locator('.findings-list article')).toHaveCount(1);
  await expect(page.locator('.findings-list article')).toContainText('torso');
  await page.getByRole('button', { name: 'Add to notes' }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue(/torso/);
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('textbox', { name: 'Clinical summary' }).fill('Right wrist pain following a fall.');
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Student differential for review.');
  await page.getByRole('textbox', { name: 'Proposed investigations' }).fill('Discuss appropriate imaging with supervisor.');
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Explain next steps and arrange review.');
  await page.getByRole('button', { name: /finish and view debrief/i }).click();
  await expect(page.getByRole('region', { name: 'Plan score' })).toContainText('4/4 plan sections completed');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Student differential for review.');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export session (JSON)' }).click();
  const download = await downloadPromise;
  const stream = (await download.createReadStream())!;
  let text = ''; for await (const chunk of stream) text += chunk;
  const saved = JSON.parse(text);
  expect(saved.session.case.id).toBe('wrist-fall');
  expect(saved.session.history.map((turn: { kind: string }) => turn.kind)).toEqual(['dialogue', 'exam']);
  expect(saved.notes).toContain('torso');
  expect(saved.plan.summary).toContain('Right wrist');
  expect(errors).toEqual([]);
});

test('mock fallback, themes, notes, and fullscreen controls remain available', async ({ page }) => {
  await page.goto('/?engine=mock');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Dark mode', exact: true }).click();
  await page.getByRole('button', { name: 'Close Settings' }).click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill('Saved fallback notes');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Clinical notes', exact: true })).toHaveValue('Saved fallback notes');
  await page.getByRole('button', { name: 'Open clinical notes fullscreen' }).click();
  await expect(page.getByRole('button', { name: 'Exit clinical notes fullscreen' })).toBeVisible();
  await page.getByRole('button', { name: 'Exit clinical notes fullscreen' }).click();
  await page.getByRole('button', { name: 'Close Notes' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('I fell yesterday');
});

test('Talk opens at the face camera and shares the clinic room with Exam', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const room = page.waitForResponse(response => response.url().includes('daylight-room.webp'));
  await page.goto('/?engine=local');
  expect((await room).ok()).toBe(true);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const stage = page.locator('.portrait-stage');
  await expect(stage.locator('.patient-model')).toHaveCSS('animation-name', 'patient-arrive');
  await expect(page.getByRole('img', { name: /face view of Nora Weber/ })).toBeVisible();
  await expect(page.locator('.scene-shell')).toHaveCSS('background-image', /daylight-room/, { pseudo: 'before' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(stage.locator('.patient-model')).toHaveCSS('animation-name', 'none');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(page.getByRole('group', { name: /full body view of Nora Weber/ })).toBeVisible();
  await expect(page.locator('.exam-model-panel .patient-model')).toHaveCSS('background-image', /daylight-room/);
});

test('debrief scores communication, suggests missed questions and prints to PDF', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('I fell yesterday');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  for (const text of ['Any paraesthesia distal to the injury?', 'Why didn\'t you come in yesterday?', 'Where does it hurt?']) {
    await question.fill(text);
    await question.press('Enter');
    await page.getByRole('button', { name: 'Transcript', exact: true }).click();
    const log = page.getByRole('dialog', { name: 'Transcript', exact: true });
    await expect(log.locator('.transcript-line.student').last()).toContainText(text.slice(0, 12));
    await expect(log.locator('.transcript-line').last()).toHaveClass(/patient/);
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Debrief', exact: true }).click();
  const comm = page.locator('section[aria-labelledby="debrief-communication-title"]');
  await expect(comm.getByRole('heading', { name: 'How you asked' })).toBeVisible();
  await expect(comm).toContainText('paraesthesia');
  await expect(comm).toContainText('Lines to rephrase');
  const facts = page.getByRole('table', { name: 'Case, responses and notes' });
  await expect(facts.getByRole('columnheader')).toHaveText(['History topic', 'Your question', "Patient's words", 'Your note · not scored', 'Status']);
  await expect(facts).toContainText('Suggested question');
  await expect(facts).toContainText('Where does it hurt?');
  await expect(facts).toContainText(/Turn \d+ · Shown as text/);
  await expect(facts).toContainText('No notes were taken.');
  await expect(facts.getByText('Not said by the patient')).toHaveCount(0);
  const diagnosis = page.getByText('No diagnosis submitted.', { exact: true });
  await expect(diagnosis).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.scene-bar')).toBeHidden();
  await expect(diagnosis).toBeVisible();
  await expect(comm).toBeVisible();
  await expect(page.locator('.debrief-print-meta')).toBeVisible();
  await page.pdf({ path: 'test-results/debrief.pdf', format: 'A4', printBackground: true });
});

test('printing expands every debrief section', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Debrief', exact: true }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Preview sample session' }).click();
  await expect(page.getByText('Sample · incomplete encounter')).toBeVisible();
  const table = page.getByRole('table', { name: 'Case, responses and notes' });
  await expect(table).toContainText(/Turn \d+ · Audio played/);
  await expect(table).toContainText('Audio cut off');
  const sections = page.getByRole('navigation', { name: 'Debrief sections' });
  await sections.getByRole('link', { name: /Patient trust over time/ }).click();
  await expect(page.getByRole('heading', { name: 'Trust timeline' })).toBeInViewport();
  const collapsed = page.locator('.debrief details:not([open])');
  const before = await collapsed.count();
  expect(before).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  await expect(collapsed).toHaveCount(0);
  await expect(page.getByRole('img', { name: /Internal trust metric/ })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(collapsed).toHaveCount(before);
});

test('a mock debrief shows empty states without flags', async ({ page }) => {
  await page.goto('/?engine=mock');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill('Yesterday evening. It hurt right away.');
  await page.getByRole('button', { name: 'Close Notes' }).click();
  await page.getByRole('button', { name: 'Debrief', exact: true }).click();
  await expect(page.getByText('Nothing to compare yet')).toBeVisible();
  await expect(page.getByText('No backend exam history')).toBeVisible();
  await expect(page.getByText('Not said by the patient')).toHaveCount(0);
});

test('a case service with history only leaves the fact comparison empty', async ({ page }) => {
  await page.route('**/sessions/*/debrief', route => route.fulfill({ status: 404, json: { detail: 'Not Found' } }));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('right wrist');
  await page.getByRole('button', { name: 'Debrief', exact: true }).click();
  await expect(page.getByText(/returned history without a fact list/)).toBeVisible();
  await expect(page.getByText('Nothing to compare yet')).toBeVisible();
  await expect(page.getByText('Not said by the patient')).toHaveCount(0);
});

test('exam camera zooms to the clicked spot and eases back', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('I fell yesterday');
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
  await expect(page.locator('.findings-list article')).toHaveCount(1);
  await page.waitForTimeout(2800);
  await canvas.screenshot({ path: 'test-results/exam-returned.png' });
});

test('case-text review keeps the unanswered question and student diagnosis with the encounter', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('I fell yesterday');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const req = page.waitForRequest(request => request.url().endsWith('/utterances'));
  await question.fill('Blood type?');
  await question.press('Enter');
  expect((await req).postDataJSON()).toMatchObject({ text: 'Blood type?', trust_score: 50 });
  await expect(page.locator('.transcript-line.patient').last()).toContainText('ask that another way');
  await expect(page.getByText(/internal simulator metric/i)).not.toBeVisible();

  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  const submitted = 'Uncertain wrist injury — I would discuss imaging.';
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill(submitted);
  await page.getByRole('button', { name: 'Debrief', exact: true }).click();
  await expect(page.getByText(/Suspected scaphoid fracture following acute trauma/).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary' }).getByText(submitted, { exact: true })).toBeVisible();
  await expect(page.getByText(/asked, not confirmed/i).first()).toBeVisible();
  await expect(page.locator('main')).toContainText(/blood type/i);
});
