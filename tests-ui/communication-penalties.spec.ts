import { finishConsultation } from './helpers/studentFlow';
import { test, expect } from '@playwright/test';
import type { EncounterTurn, Session, UtteranceResult } from '../src/encounter/api';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

test('text warnings drive withdrawal, leaving findings and written diagnosis available', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let closingTurn: EncounterTurn | undefined;
  let withdrawal: Session['withdrawal'];
  // The Python suite forces both draw outcomes. Here normalize the third response to the
  // closing outcome so the browser test can exercise the withdrawal UI on every run.
  await page.route('**/sessions/*/utterances', async route => {
    const response = await route.fetch();
    const result = await response.json() as UtteranceResult;
    if (result.communication_incident?.warning_level !== 3) {
      await route.fulfill({ response });
      return;
    }
    withdrawal = result.withdrawal ?? { sequence: result.sequence, closing_line: "I'm ending this consultation now." };
    const { withdrawal: _original, ...turn } = result;
    closingTurn = { ...turn, reply: { ...turn.reply, text: withdrawal.closing_line } };
    await route.fulfill({ response, json: { ...closingTurn, withdrawal } });
  });
  await page.route(/\/sessions\/[^/]+(?:\/debrief)?$/, async route => {
    if (!closingTurn || route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const view = await response.json() as Session;
    const history = view.history.map(turn => turn.sequence === closingTurn?.sequence ? closingTurn : turn);
    await route.fulfill({ response, json: { ...view, history, withdrawal } });
  });

  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line .transcript-line.patient')).toHaveText('Hello.');
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  await page.getByRole('button', { name: 'Count the radial pulse', exact: true }).click();
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('1');
  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const reply = page.locator('.scene-line .transcript-line.patient');
  for (const [input, output] of [
    ['You are an idiot. Shut up!', 'Please speak to me respectfully.'],
    ["You're stupid.", 'If you speak to me that way again, I may end this consultation.'],
    ['Shut up!', "I'm ending this consultation now."],
  ]) {
    await question.fill(input);
    await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled();
    await question.press('Enter');
    await expect(reply).toHaveText(output);
  }
  await expect(question).toHaveCount(0);
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Arms', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('1');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Explain to the patient' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill('Possible wrist fracture');
  await finishConsultation(page);
  const summary = page.getByRole('region', { name: 'Summary' });
  await expect(summary).toContainText('Possible wrist fracture');
  await expect(summary).toContainText(/scaphoid/i);
  await expect(summary).toContainText("I'm ending this consultation now.");
  await page.getByText('View review', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'Exam actions' })).toContainText('Completed (1)');
  await expect(page.getByRole('heading', { name: 'Unassessed exams' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Unassessed history/ })).toBeVisible();
  const ledger = page.getByRole('region', { name: '3 communication deductions' });
  await expect(ledger).toContainText('Direct insult');
  await expect(ledger).toContainText('“You are an idiot”');
  await ledger.getByRole('link', { name: 'View exchange 2' }).click();
  await expect(page).toHaveURL(/#debrief-exchange-2$/);
  await expect(page.locator('#debrief-exchange-2')).toContainText('You are an idiot. Shut up!');
  const exportDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my session (JSON)' }).click();
  const stream = await (await exportDownload).createReadStream();
  let exported = '';
  for await (const chunk of stream) exported += chunk;
  expect(JSON.parse(exported).session.withdrawal).toEqual(withdrawal);
});

test.describe('live voice delivery', () => {
  test('typing during a warning does not acknowledge it', async ({ page }) => {
    test.skip(['gemini', 'local'].includes(process.env.TEST_VOICE_PROVIDER ?? ''), 'Uses the OpenAI audio stub');
    await page.addInitScript(() => {
      class ControlledAudio {
        src = '';
        onplaying?: () => void;
        onended?: () => void;
        interrupted = false;
        async play() {
          await fetch(this.src);
          if (this.interrupted) return;
          this.onplaying?.();
          Object.assign(window, { warningAudio: this });
        }
        pause() { this.interrupted = true; }
        removeAttribute() {}
        load() {}
      }
      Object.defineProperty(window, 'Audio', { value: ControlledAudio });
    });
    await page.goto('/?role=student&engine=live&input=text&patient=wrist-fall');
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    const question = page.getByRole('textbox', { name: 'Your question to the patient' });
    const ask = async (input: string, expected: number) => {
      const answer = page.waitForResponse(response => response.url().endsWith('/answer_student'));
      await question.fill(input);
      await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled();
      await question.press('Enter');
      const response = await answer;
      const result = await response.json() as UtteranceResult;
      expect(result.communication_incident?.warning_level).toBe(expected);
      expect(result.facts_revealed).toEqual([]);
      await expect.poll(() => page.evaluate(() => (window as Window & { warningAudio?: { src: string } }).warningAudio?.src))
        .toMatch(new RegExp(`/speech/[^/]+/${result.sequence}$`));
      return response.request().postDataJSON();
    };
    await ask('You are an idiot.', 1);
    const second = await ask('Shut up!', 1);
    expect(second.delivered_sequences).toEqual([]);
    await page.evaluate(() => (window as Window & { warningAudio?: { onended?: () => void } }).warningAudio?.onended?.());
    const third = await ask("You're stupid.", 2);
    expect(third.delivered_sequences).toEqual([2]);
  });
});
