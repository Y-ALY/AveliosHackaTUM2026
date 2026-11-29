import { finishConsultation } from './helpers/studentFlow';
import { expect, test } from '@playwright/test';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

test('the case board credits a companion and the next visit remembers the previous tone', async ({ page }) => {
  await page.route('**/api/trust', route => {
    const { exchangeId } = route.request().postDataJSON();
    return route.fulfill({ json: {
      exchangeId, delta: -5, reason: 'The student sounded rushed.',
      feedbackFlag: null, feedbackExchangeId: null, source: 'mock',
    } });
  });
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.getByRole('radio', { name: 'With companion' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.current-companion')).toContainText("Nora's sister");

  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  for (const question of ['What worries you most?', 'Do you smoke?']) {
    await input.fill(question);
    await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled();
    const reply = page.waitForResponse(response => response.url().endsWith('/utterances'));
    await input.press('Enter');
    const turn = await (await reply).json();
    await expect(page.locator('.scene-line .current-utterance')).toContainText(turn.reply.text);
    if (question === 'What worries you most?') {
      await expect(page.locator('.current-companion')).toContainText("She's been fretting");
    } else {
      await expect(page.locator('.current-companion')).toHaveCount(0);
    }
  }
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await page.getByText('View transcript', { exact: true }).click();
  const transcript = page.getByRole('region', { name: 'Transcript', exact: true });
  await expect(transcript).toContainText('What worries you most?');
  await expect(transcript).toContainText("She's been fretting");
  await expect(transcript).toContainText('Mia');

  await expect.poll(async () => page.evaluate(() => {
    const visits = JSON.parse(localStorage.getItem('avelios.lastVisits') ?? '{}');
    return visits['wrist-fall']?.trust;
  })).toBe(40);
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.getByRole('radio', { name: 'Follow-up visit' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toContainText('Oh. Hello again.');
  await expect(page.locator('.current-companion')).toHaveCount(0);
});

test('live voice keeps companion remarks silent and speaks the authored results visit', async ({ page }) => {
  test.skip(['gemini', 'local'].includes(process.env.TEST_VOICE_PROVIDER ?? ''), 'Uses the OpenAI audio stub');
  await page.addInitScript(() => {
    const clips: { url: string; voice: string; input: string }[] = [];
    Object.assign(window, { clips });
    async function readClip(url: string) {
      const response = await fetch(url);
      clips.push({ url, ...await response.json() });
    }
    class CompleteAudio {
      src = '';
      onplaying?: () => void;
      onended?: () => void;
      async play() {
        await readClip(this.src);
        this.onplaying?.();
        this.onended?.();
      }
      pause() {}
      removeAttribute() {}
      load() {}
    }
    Object.defineProperty(window, 'Audio', { value: CompleteAudio });
    HTMLMediaElement.prototype.play = async function () { await readClip(this.src); };
  });

  await page.goto('/?role=student&engine=live&input=text&patient=wrist-fall');
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.getByRole('radio', { name: 'With companion' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  const clip = (suffix: string) => page.evaluate(url => {
    const clips = (window as Window & { clips?: { url: string; voice: string; input: string }[] }).clips;
    return clips?.find(item => item.url.endsWith(url));
  }, suffix);
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect.poll(() => clip('/0')).toMatchObject({ voice: 'marin', input: 'Hello.' });
  await expect(page.locator('.current-companion')).toContainText("I'm Mia");

  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  const panel = page.getByRole('region', { name: 'Results visit' });
  await panel.getByRole('button', { name: 'Start results visit' }).click();
  await expect.poll(() => clip('/results-opening')).toMatchObject({ voice: 'marin', input: expect.stringContaining('X-ray') });

  await panel.getByRole('textbox').fill('There is a break in a small bone in your wrist.');
  await panel.getByRole('button', { name: 'Say it' }).click();
  await expect(panel.getByText(/Wait\. It's broken\?/)).toBeVisible();
  await expect.poll(() => clip('/results-blunt')).toMatchObject({ voice: 'marin', input: expect.stringContaining("It's broken?") });
  expect(await clip('/companion-0')).toBeUndefined();
  await panel.getByRole('button', { name: 'Finish visit' }).click();
  await expect(panel.getByRole('heading', { name: /Breaking news checklist/ })).toContainText('2 of 7');
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.getByText(/Wait\. It's broken\?/)).toHaveCount(0);
});
