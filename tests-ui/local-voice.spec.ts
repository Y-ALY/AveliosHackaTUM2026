import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { monoPcmWav } from '../server/patient/wav.js';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);
test.skip(process.env.TEST_VOICE_PROVIDER !== 'local', 'Requires the installed Kokoro and Whisper.cpp models');

declare global {
  interface Window {
    playTestQuestion: (base64: string) => Promise<void>;
    microphoneRequests: number;
  }
}

test('Kokoro speaks typed and Whisper.cpp microphone replies without a hosted provider', async ({ page }) => {
  test.setTimeout(300000);
  const microphoneFixture = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { speakKokoro } from './server/patient/localVoice.js';
    process.stdout.write(await speakKokoro('When did the pain start?', 'am_michael'));
  `]);
  const generated = Boolean(process.env.PATIENT_DIALOGUE_PROVIDER &&
    process.env.PATIENT_DIALOGUE_PROVIDER !== 'authored');
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    window.microphoneRequests = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.microphoneRequests++;
      const input = new AudioContext();
      const mic = input.createMediaStreamDestination();
      window.playTestQuestion = async base64 => {
        await input.resume();
        const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
        const source = input.createBufferSource();
        source.buffer = await input.decodeAudioData(bytes.buffer);
        source.connect(mic);
        await new Promise<void>(resolve => {
          source.onended = () => resolve();
          source.start(input.currentTime + 0.15);
        });
      };
      return mic.stream;
    };
    // A browser fallback would hide a failure of the local synthesis route.
    Object.defineProperty(window, 'speechSynthesis', { value: undefined });
  });
  const health = await page.request.get('/api/health');
  expect(await health.json()).toMatchObject({ voiceProvider: 'local', localVoice: { kokoro: true, whisper: true } });
  await page.goto('/?role=student&patient=wrist-fall');
  await expect(page.getByRole('link', { name: 'Voice', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'Text', exact: true }).click();
  await expect(page.getByText('Type your questions. The patient replies aloud.')).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.getByRole('radio', { name: 'With companion' }).check();
  await page.getByRole('button', { name: 'Close settings' }).click();
  const companionAudio = page.waitForResponse(response => response.url().endsWith('/speech/1/companion-0'), { timeout: 90000 });
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.current-companion')).toContainText("I'm Mia");
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await expect(question).toBeVisible();
  expect(await page.evaluate(() => window.microphoneRequests)).toBe(0);
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  const transcript = page.getByRole('dialog', { name: 'Transcript' });
  const latest = transcript.locator('.transcript-line.patient').last();
  await expect(latest).toContainText('Hello.');
  await expect(latest.locator('.speaker')).toHaveText('Patient', { timeout: 15000 });

  const intro = await companionAudio;
  expect(intro.ok()).toBe(true);
  expect(intro.headers()['content-type']).toBe('audio/wav');

  const typedAudio = page.waitForResponse(response => /\/speech\/1\/1$/.test(response.url()), { timeout: 140000 });
  const typedTurn = page.waitForResponse(response => response.url().endsWith('/answer_student'), { timeout: 120000 });
  await question.fill(generated ? 'What about when you turn a key?' : "What's your issue?");
  await question.press('Enter');
  const reply = await (await typedTurn).json();
  if (generated) {
    expect(reply.interpreter).toBe('generated');
    expect(reply.facts_revealed).toContain('function');
    expect(reply.reply.text).toMatch(/\b(?:key|lock)\b/i);
  }
  await expect(latest).toContainText(generated ? reply.reply.text : 'My wrist hurts.', { timeout: 35000 });
  const wav = await typedAudio;
  expect(wav.ok()).toBe(true);
  expect(wav.headers()['content-type']).toBe('audio/wav');
  if (generated) expect(wav.headers()['x-patient-speech']).toBe('synthesized');
  const bytes = await wav.body();
  expect(bytes.subarray(0, 4).toString()).toBe('RIFF');
  expect(bytes.length).toBeGreaterThan(24000);
  await expect(latest.locator('.speaker')).toHaveText('Patient', { timeout: 35000 });
  await expect(page.getByLabel('Response delay')).toContainText('keyboard');
  await transcript.getByRole('button', { name: 'Close Transcript' }).click();

  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  const talk = page.getByRole('button', { name: 'Hold to talk' });
  await expect(talk).toBeEnabled({ timeout: 15000 });
  const recording = page.waitForResponse(response => response.url().endsWith('/recording'));
  const spokenTurn = page.waitForResponse(response => response.url().endsWith('/answer_student'), { timeout: 135000 });
  const spokenAudio = page.waitForResponse(response => /\/speech\/1\/2$/.test(response.url()), { timeout: 155000 });
  await talk.focus();
  await page.keyboard.down('Space');
  await page.evaluate(base64 => window.playTestQuestion(base64), microphoneFixture.toString('base64'));
  await page.keyboard.up('Space');
  const recorded = await recording;
  expect(recorded.ok()).toBe(true);
  expect((await recorded.json()).text).toMatch(/when did the pain start/i);
  if (generated) {
    const reply = await (await spokenTurn).json();
    expect(reply.interpreter).toBe('generated');
    expect(reply.facts_revealed).toContain('timing');
    expect(reply.reply.text).toMatch(/yesterday|last (?:night|evening)/i);
  }
  const silence = await page.request.post(recorded.url(), {
    headers: { 'Content-Type': 'audio/wav' }, data: monoPcmWav(Buffer.alloc(32000), 16000),
  });
  expect(await silence.json()).toEqual({ text: '' });
  expect((await spokenAudio).ok()).toBe(true);
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(latest).toContainText(/yesterday|last (?:night|evening)/i, { timeout: 20000 });
  await expect(latest.locator('.speaker')).toHaveText('Patient', { timeout: 20000 });
  await expect(page.getByLabel('Response delay')).toContainText('speech');
});

test('Kokoro changes its delivery for a rude question and a painful exam', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&engine=live&input=text&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await expect(question).toBeVisible();
  const audioFor = (sequence: number) => page.waitForResponse(response => response.url().endsWith(`/speech/1/${sequence}`));
  const rude = audioFor(1);
  await question.fill('Stop complaining. Where does it hurt?');
  await question.press('Enter');
  await expect(page.getByRole('img', { name: /face view of Nora/ })).toHaveAccessibleDescription(/annoyed/);
  expect((await (await rude).body()).readUInt32LE(24)).toBe(21360);
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const palpate = page.getByRole('button', { name: /palpate.*right wrist/i });
  await expect(palpate).toBeEnabled({ timeout: 15000 });
  const painful = audioFor(2);
  await palpate.click();
  const body = page.getByRole('group', { name: /full body view of Nora/ });
  await expect(body).toHaveAccessibleDescription(/distressed/);
  expect((await (await painful).body()).readUInt32LE(24)).toBe(26880);
  await expect(page.locator('.scene-nametag').filter({ hasText: 'Responding to the exam' })).toBeVisible();
  await expect(body).toHaveAccessibleDescription(/annoyed/, { timeout: 15000 });
});
