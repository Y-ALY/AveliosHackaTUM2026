import { test, expect } from '@playwright/test';

test('one case remains shared through interview, examination, plan and export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.getByText('I fell yesterday and my right wrist still hurts.', { exact: true })).toBeVisible();
  const notes = page.getByRole('textbox', { name: 'Clinical notes', exact: true });
  await notes.fill('Wrist pain after a fall.');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('When did it start?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('yesterday');
  await page.getByRole('button', { name: /02.*Exam/ }).click();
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
  await page.getByRole('button', { name: /03.*Plan/ }).click();
  await page.getByRole('textbox', { name: 'Clinical summary' }).fill('Right wrist pain following a fall.');
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Student differential for review.');
  await page.getByRole('textbox', { name: 'Proposed investigations' }).fill('Discuss appropriate imaging with supervisor.');
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Explain next steps and arrange review.');
  await page.getByRole('button', { name: /04.*Debrief/ }).click();
  await expect(page.locator('.debrief-stats')).toContainText('4/4');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export complete session' }).click();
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
  await expect(page.locator('.transcript-line.patient').first()).toContainText('I fell yesterday');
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

test('case-text review keeps the unanswered question and student diagnosis with the encounter', async ({ page }) => {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toContainText('I fell yesterday');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const req = page.waitForRequest(request => request.url().endsWith('/utterances'));
  await question.fill('Blood type?');
  await question.press('Enter');
  expect((await req).postDataJSON()).toMatchObject({ text: 'Blood type?', trust_score: 50 });
  await expect(page.locator('.transcript-line.patient').last()).toContainText('ask that another way');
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
