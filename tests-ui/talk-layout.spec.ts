import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';

test('consultation navigation and tools split across desktop and fit on mobile', async ({ page }) => {
  await page.goto('/student?engine=mock');
  await startConsultation(page);
  const banner = page.locator('header').filter({ has: page.getByRole('navigation', { name: 'Consultation phases' }) });
  await expect(banner.getByRole('button', { name: 'View case handoff' })).toContainText('Handoff');
  for (const name of ['Open notes', 'Open transcript', 'Open settings', /^Switch to (light|dark) mode$/]) {
    const action = banner.getByRole('button', { name, exact: true });
    await expect(action.locator('svg')).toBeVisible();
    await expect.poll(async () => {
      const box = (await action.boundingBox())!;
      return Math.abs(box.width - box.height);
    }, { message: `${name} has a square control at rest` }).toBeLessThan(0.5);
  }
  await expect(banner.getByRole('timer', { name: 'Elapsed time' })).toHaveText(/^\s*\d+:\d{2}\s*$/);
  const navigation = banner.locator('.cue-header-start');
  const tools = banner.locator('.scene-header-end');
  for (const [width, phase] of [[1504, 'Talk'], [1100, 'Examine'], [1024, 'Prescribe'], [600, 'Examine'], [390, 'Prescribe'], [320, 'Examine']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await banner.getByRole('button', { name: phase, exact: true }).click();
    await expect(banner).toBeInViewport({ ratio: 1 });
    const frame = (await banner.boundingBox())!;
    const buttons = await banner.getByRole('button').all();
    const boxes = await Promise.all(buttons.map(async button => (await button.boundingBox())!));
    const timer = (await banner.getByLabel('Elapsed time').boundingBox())!;
    for (const box of [...boxes, timer]) {
      expect(box.x).toBeGreaterThanOrEqual(frame.x);
      expect(box.y).toBeGreaterThanOrEqual(frame.y);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
    }
    if (width >= 1024) {
      await expect(navigation).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(tools).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const left = (await navigation.boundingBox())!;
      const right = (await tools.boundingBox())!;
      expect(left.x).toBeCloseTo(frame.x, 0);
      expect(right.x + right.width).toBeCloseTo(frame.x + frame.width, 0);
      expect(right.x).toBeGreaterThan(left.x + left.width);
      expect(timer.x).toBeGreaterThanOrEqual(right.x);
      for (const box of boxes) expect(box.height).toBeCloseTo(boxes[0].height, 0);
      for (const box of [...boxes, timer]) {
        expect(box.y + box.height / 2).toBeCloseTo(frame.y + frame.height / 2, 0);
      }
    } else {
      await expect(banner).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const actions = await banner.locator('.scene-tools button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
      expect(actions[0].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
      for (const box of actions) {
        expect(box.y).toBeCloseTo(actions[0].y, 0);
        expect(box.height).toBeCloseTo(actions[0].height, 0);
      }
    }
  }
});

test('Talk keeps the scene visible while the transcript can be quoted into notes', async ({ page }) => {
  const keyWarnings: string[] = [];
  page.on('console', message => {
    if (/same key|unique "key" prop/.test(message.text())) keyWarnings.push(message.text());
  });
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  const notes = page.getByRole('button', { name: 'Open notes', exact: true });
  const transcript = page.getByRole('button', { name: 'Open transcript', exact: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await startConsultation(page);
  await expect(page.locator('.scene-line')).toContainText('Hello.');
  await expect(page.getByRole('heading', { name: 'Nora Weber' })).toHaveCSS('font-size', '20px');
  await expect(page.getByLabel('Response delay')).toContainText('Response delay');
  await expect(page.locator('.current-utterance')).toHaveCSS('font-size', '24px');
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('Could you tell me more?');
  await expect(transcript).toBeVisible();
  await transcript.click();
  const history = page.getByRole('dialog', { name: 'Transcript' });
  await expect.poll(() => history.evaluate(panel => Math.round(panel.getBoundingClientRect().right))).toBe(page.viewportSize()!.width);
  const speaker = history.locator('.transcript-line.patient .speaker').first();
  await expect(speaker).toHaveText('Patient');
  await expect(speaker).toHaveCSS('font-size', '13px');
  await history.getByRole('button', { name: /Hello./ }).click();
  await expect(history.getByRole('status')).toContainText('Quote added to notes');
  await history.getByRole('tab', { name: 'Transcript' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Notes' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Clinical notes' })).toHaveCSS('font-size', '20px');
  await expect(page.getByRole('tabpanel', { name: 'Notes' }).getByRole('textbox')).toHaveValue(/Hello./);
  await question.fill('Where does it hurt?');
  await page.getByRole('tab', { name: 'Notes' }).press('End');
  await page.keyboard.press('Escape');
  await expect(history).toHaveCount(0);

  await notes.click();
  const notebook = page.getByRole('dialog', { name: 'Notes' });
  await expect(notebook.getByRole('textbox')).toHaveValue('Patient: “Hello.”');
  await expect(notebook.getByRole('status')).toHaveText('Saved in this tab');
  await expect(notebook.getByText('Private', { exact: true })).toHaveCount(0);
  await notebook.getByRole('button', { name: 'Close notes' }).click();
  await expect(notes).toBeFocused();
  await expect(question).toHaveValue('Where does it hurt?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await transcript.click();
  await expect(history.locator('.transcript-line.student .speaker').last()).toHaveText('You');
  expect(keyWarnings).toEqual([]);
});

test('the patient name shows when the patient is responding', async ({ page }) => {
  await page.goto('/?role=student&engine=mock&patient=wrist-fall');
  await startConsultation(page);
  const interview = page.getByRole('region', { name: 'Interview with your patient' });
  const status = interview.locator('.scene-nametag span');
  await expect(interview.locator('.current-utterance')).toHaveText('Hello.', { timeout: 20000 });
  await expect(interview.getByRole('heading', { name: 'Nora Weber' })).toBeVisible();
  await expect(status).toHaveText('Listening', { timeout: 15000 });
  await interview.getByRole('textbox', { name: 'Your question to the patient' }).fill('When did the pain start?');
  await interview.getByRole('button', { name: 'Send question' }).click();
  await expect(status).toHaveText('Responding');
  await expect(status).toHaveCSS('font-size', '13px');
  await expect(status).toHaveText('Listening', { timeout: 15000 });
});
