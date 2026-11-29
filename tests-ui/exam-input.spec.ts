import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';

for (const input of ['keyboard', 'microphone'] as const) {
  test(`the first exam snapshot preserves an in-progress ${input} question`, async ({ page, context }) => {
    test.skip(input === 'microphone' && !['gemini', 'local'].includes(process.env.TEST_VOICE_PROVIDER ?? ''),
      'Uses a hold-to-talk provider and the browser fake microphone');
    await context.grantPermissions(['microphone']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    let releaseSnapshot!: () => void;
    const pending = new Promise<void>(resolve => { releaseSnapshot = resolve; });
    await page.route(/\/(?:case-api\/api\/v1\/sessions\/[^/]+|api\/voice\/[^/]+\/case)$/, async route => {
      await pending;
      await route.continue();
    });
    await page.goto(input === 'keyboard' ? '/?engine=local#choose' : '/#choose');
    await page.getByRole('link', { name: 'Student mode', exact: true }).click();
    await startConsultation(page);
    const exam = page.getByRole('button', { name: 'Examine', exact: true });
    await exam.click();
    const arms = page.getByRole('group', { name: 'Body areas' }).getByRole('button', { name: 'Arms' });
    await expect(arms).toBeDisabled();
    if (input === 'keyboard') {
      const question = page.getByRole('textbox', { name: 'What you say to the patient' });
      await question.pressSequentially('Where does it hurt');
      releaseSnapshot();
      await expect(arms).toBeEnabled();
      await expect(question).toBeFocused();
      await page.keyboard.type('?');
      await expect(question).toHaveValue('Where does it hurt?');
      const answer = page.waitForRequest(request => request.url().endsWith('/utterances'));
      await question.press('Enter');
      expect((await answer).postDataJSON().text).toBe('Where does it hurt?');
    } else {
      const mic = page.locator('.ptt-button:visible');
      await expect(mic).toBeEnabled();
      await mic.hover();
      await page.mouse.down();
      await expect(mic).toHaveAttribute('aria-pressed', 'true');
      // Exam actions stay disabled during speech. The options request starts when the snapshot is applied.
      const options = page.waitForResponse(response => response.url().endsWith('/exam-options') && response.ok());
      releaseSnapshot();
      await options;
      await expect(mic).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(600); // Capture frames from the fake microphone before releasing the button.
      const recording = page.waitForResponse(response => response.url().endsWith('/recording'));
      await page.mouse.up();
      const response = await recording;
      expect(response.ok()).toBe(true);
      const wav = response.request().postDataBuffer()!;
      expect(wav.subarray(0, 4).toString()).toBe('RIFF');
      expect(wav.length).toBeGreaterThan(44);
    }
    await expect(exam).toHaveAttribute('aria-current', 'step');
  });
}
