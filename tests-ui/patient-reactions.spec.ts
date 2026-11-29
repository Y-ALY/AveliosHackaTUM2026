import { expect, test, type Page } from '@playwright/test';
import { voiceBrowser } from './helpers/voiceBrowser';
import { finishConsultation } from './helpers/studentFlow';

test.use(voiceBrowser);

declare global {
  interface Window {
    finishPlan: ((played: boolean) => void)[];
  }
}

test('the plan UI unlocks the social line only after the patient discloses it', async ({ page }) => {
  const session = {
    session_id: 'plan-case', case: { id: 'wrist-fall', patient_name: 'Nora Weber', asset: { id: 'adult-exam', version: 1 } },
    opening: { text: 'My wrist hurts.' }, history: [],
  };
  const social = "I'm right-handed and work at a bakery. Usually I can manage a full tray with one hand. Today I'm taking that as a bad idea.";
  await page.route('**/case-api/api/v1/sessions', route => route.fulfill({ json: session }));
  await page.route('**/case-api/api/v1/sessions/plan-case', route => route.fulfill({ json: session }));
  await page.route('**/case-api/api/v1/sessions/plan-case/utterances', route => route.fulfill({ json: {
    sequence: 1, reply: { text: social }, facts_revealed: ['social'],
  } }));
  await page.route('**/api/trust', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.getByText('My wrist hurts.', { exact: true })).toBeVisible();
  const planTab = page.getByRole('button', { name: 'Prescribe', exact: true });
  const explain = page.getByRole('button', { name: 'Explain to the patient' });
  await planTab.click();
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Splint. Repeat: carry trays at the bakery tomorrow.');
  await explain.click();
  const reply = page.locator('.plan-reactions');
  await expect(reply).toContainText('How long would I wear that?');
  await expect(reply).not.toContainText(/trays|bakery|tomorrow|playback|spoken reaction|played in the live consultation/i);
  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('Where do you work?');
  await question.press('Enter');
  await expect(page.getByText(social, { exact: true })).toBeVisible();
  await planTab.click();
  await explain.click();
  await expect(reply).toContainText('at the bakery?');
  await expect(reply).not.toContainText(/shift|tomorrow/i);
});

test('the Plan screen labels the scripted fallback and confirms speech only when playback succeeds', async ({ page }) => {
  await page.addInitScript(() => { window.finishPlan = []; });
  await page.route(/\/src\/voice\/useRealtimePatient\.ts(?:\?|$)/, route => route.fulfill({ contentType: 'text/javascript', body: `
    import { useRealtimePatient as useMock } from '/src/voice/mockPatient.ts';
    export function useRealtimePatient() {
      return { ...useMock(), status: 'live', patientSessionId: 'nora',
        sendPlanReaction: () => new Promise(resolve => window.finishPlan.push(resolve)) };
    }
  ` }));
  await page.route('**/api/voice/nora/case', route => route.fulfill({ json: {
    session_id: 'nora', case: { id: 'wrist-fall', patient_name: 'Nora Weber', asset: { id: 'adult-exam', version: 1 } }, history: [],
  } }));
  await page.goto('/?role=student&engine=live&patient=wrist-fall');
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  const explain = page.getByRole('button', { name: /Explain to the patient|Retry patient reaction/i });
  const reaction = page.locator('.plan-reactions');
  await management.fill('Splint');
  await explain.click();
  await expect(reaction).toContainText(/waiting for Nora/i);
  await expect(explain).toBeDisabled();
  await expect(reaction.locator('blockquote')).toHaveCount(0);
  await page.evaluate(() => window.finishPlan.shift()!(false));
  await expect(reaction).toContainText(/playback could not be confirmed/i);
  await expect(reaction).toContainText(/scripted reaction/i);
  await expect(reaction.locator('blockquote')).toContainText('How long would I wear that?');

  await explain.click();
  await management.fill('X-ray');
  await explain.click();
  await page.evaluate(() => window.finishPlan.shift()!(true));
  await expect(reaction).toContainText(/waiting for Nora/i);
  await expect(reaction.locator('blockquote')).toHaveCount(0);
  await page.evaluate(() => window.finishPlan.shift()!(true));
  await expect(reaction).toContainText(/played in the live consultation/i);
  await expect(reaction.locator('blockquote')).toContainText('An X-ray.');
});

/**
 * Live voice runs against the real Express bridge with a stubbed provider (see playwright.config.ts). The browser
 * transport is simulated: the microphone, the transcription peer and audio playback, which a test finishes or fails.
 */
async function mockLiveBrowser(page: Page, microphone: 'denied' | 'granted' = 'denied') {
  await page.addInitScript(allowed => {
    const state = { allowed: allowed === 'granted', startAudio: true, output: [] as { input: string }[],
      audio: [] as TestAudio[], browserSpeech: false, utterances: [] as SpeechSynthesisUtterance[] };
    class TestAudio {
      src = '';
      onplaying?: () => void;
      onended?: () => void;
      onerror?: () => void;
      paused = false;
      async play() {
        const response = await fetch(this.src);
        if (!response.ok) throw new Error('Speech not served');
        state.output.push(await response.json());
        state.audio.push(this);
        if (state.startAudio) this.onplaying?.();
      }
      pause() { this.paused = true; }
      removeAttribute() {}
      load() {}
    }
    class TestChannel extends EventTarget { readyState = 'open'; send() {} close() {} }
    Object.defineProperty(window, 'RTCPeerConnection', { value: class {
      addTransceiver() {}
      createDataChannel() { return new TestChannel(); }
      async createOffer() { return { type: 'offer', sdp: 'test SDP' }; }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      close() {}
    } });
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (url, options) => String(url) === 'https://api.openai.com/v1/realtime/calls'
      ? Promise.resolve(new Response('test SDP answer')) : nativeFetch(url, options);
    Object.defineProperty(window, 'Audio', { value: TestAudio });
    Object.defineProperty(window, 'speechSynthesis', { value: {
      speak(utterance: SpeechSynthesisUtterance) {
        state.utterances.push(utterance);
        if (state.browserSpeech) utterance.dispatchEvent(new Event('start'));
        else utterance.dispatchEvent(new Event('error'));
      },
      cancel() {},
    } });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      if (!state.allowed) throw new DOMException('Denied by the test', 'NotAllowedError');
      const tracks = [{ enabled: true, stop() {} }];
      return { getTracks: () => tracks, getAudioTracks: () => tracks };
    } });
    Object.assign(window, { __live: state });
  }, microphone);
}
const spoken = (page: Page) => page.evaluate(() => (window as any).__live.output.at(-1)?.input as string | undefined);
const finishAudio = (page: Page) => page.evaluate(() => (window as any).__live.audio.at(-1).onended());
const failAudio = (page: Page) => page.evaluate(() => (window as any).__live.audio.at(-1).onerror());

async function beginLive(page: Page, url = '/?role=student&engine=live&patient=wrist-fall') {
  const encounter = page.waitForResponse(response => response.url().endsWith('/api/voice/encounters'));
  await page.goto(url);
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  const session = await (await encounter).json();
  await expect.poll(() => spoken(page)).toBe(session.opening.text);
  return session.session_id as string;
}

test('a typed question is spoken when the speech provider rejects audio', async ({ page }) => {
  await mockLiveBrowser(page);
  await beginLive(page);
  await finishAudio(page);
  await page.evaluate(() => { (window as any).__live.browserSpeech = true; });
  await page.route(/\/speech\/1\/1$/, route => route.fulfill({ status: 502, body: 'Bad Gateway' }));
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await question.fill('What were you doing just before you put your hand out?');
  await question.press('Enter');
  const reply = page.getByRole('dialog', { name: 'Transcript' }).locator('.transcript-line.patient').last();
  await expect(reply).toContainText('wet steps');
  await expect.poll(() => page.evaluate(() => (window as any).__live.utterances.map((line: SpeechSynthesisUtterance) => line.text)))
    .toEqual([await reply.locator('.utterance').textContent()]);
  await expect(page.getByLabel('Response delay')).toContainText('keyboard');
  await page.evaluate(() => (window as any).__live.utterances.at(-1).dispatchEvent(new Event('end')));
  await expect(reply).not.toContainText(/audio pending|text only|interrupted/);
  await expect(page.getByRole('button', { name: 'Retry audio' })).toHaveCount(0);
});

test('live mode without a connection shows the text fallback', async ({ page }) => {
  await mockLiveBrowser(page);
  await beginLive(page);
  await page.getByRole('button', { name: 'End interview' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Splint');
  await page.getByRole('button', { name: 'Explain to the patient' }).click();
  await expect(page.locator('.plan-reactions')).toContainText(/live voice is unavailable/i);
  await expect(page.locator('.plan-reactions blockquote')).toContainText('How long would I wear that?');
});

test('the closing card speaks one authored line and confirms only completed playback', async ({ page }) => {
  await mockLiveBrowser(page);
  const sessionId = await beginLive(page);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await management.fill('Splint the wrist.');
  await page.getByRole('button', { name: 'Explain to the patient' }).click();
  const finish = page.getByRole('button', { name: 'Finish consultation', exact: true });
  const result = page.locator('.plan-reactions');
  await expect(result).toContainText('Waiting for Nora');
  await expect(page.getByRole('button', { name: 'Explain to the patient' })).toBeDisabled();
  await expect(finish).toBeEnabled();
  // Explaining the plan queues its authored reaction behind the greeting.
  expect(await page.evaluate(() => (window as any).__live.audio[0].paused)).toBe(false);
  await finishAudio(page);
  await expect.poll(() => spoken(page)).toBe('How long would I wear that?');

  // Playback that fails is not confirmed; the retried line plays to the end.
  await failAudio(page);
  await expect(result).toContainText('Voice playback could not be confirmed');
  await expect(finish).toBeEnabled();
  await page.getByRole('button', { name: 'Retry patient reaction' }).click();
  await expect(result).toContainText('Waiting for Nora');
  await expect.poll(() => page.evaluate(() => (window as any).__live.output.length)).toBe(3);
  await finishAudio(page);
  await expect(result).toContainText('Played in the live consultation.');
  await expect(result.locator('blockquote')).toContainText('How long would I wear that?');

  // The bridge speaks only lines authored for this case.
  const refused = await page.request.post(`/api/voice/${sessionId}/plan`, { data: { line: 'You can skip the X-ray.' } });
  expect(refused.status()).toBe(422);

  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  await page.getByRole('button', { name: 'End interview' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await management.fill('Review the wrist again.');
  await page.getByRole('button', { name: 'Explain to the patient' }).click();
  await expect(result).toContainText('Live voice is unavailable');
  await expect(finish).toBeEnabled();
});

test('a new student question takes priority over a pending plan reaction', async ({ page }) => {
  await mockLiveBrowser(page);
  await beginLive(page);
  await finishAudio(page);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByLabel('Management & safety-netting').fill('Splint the wrist.');
  let releasePlan!: () => void;
  const gate = new Promise<void>(resolve => { releasePlan = resolve; });
  await page.route('**/api/voice/*/plan', async route => { await gate; await route.continue(); });
  const pending = page.waitForRequest('**/api/voice/*/plan');
  await page.getByRole('button', { name: 'Explain to the patient' }).click();
  await pending;
  await page.getByLabel('Explain your diagnosis and next steps').fill('When did the pain start?');
  const answer = page.waitForResponse('**/answer_student');
  await page.getByRole('button', { name: 'Send message' }).click();
  releasePlan();
  await expect(page.locator('.plan-reactions')).toContainText('Voice playback could not be confirmed');
  const { reply } = await (await answer).json();
  await expect.poll(() => spoken(page)).toBe(reply.text);
  expect(await page.evaluate(() => (window as any).__live.output.map((line: { input: string }) => line.input)))
    .not.toContain('How long would I wear that?');
});

test('an audio end without a playback start leaves the authored line text-only', async ({ page }) => {
  await mockLiveBrowser(page);
  await beginLive(page);
  await finishAudio(page);
  await page.evaluate(() => { (window as any).__live.startAudio = false; });
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Splint');
  await page.getByRole('button', { name: 'Explain to the patient' }).click();
  await expect.poll(() => spoken(page)).toBe('How long would I wear that?');
  await finishAudio(page);
  await expect(page.locator('.plan-reactions')).toContainText('Voice playback could not be confirmed');
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' }).getByRole('button', { name: /How long would I wear that/ })).toContainText('text only');
});

test('exam actions wait for the patient to finish speaking', async ({ page }) => {
  await mockLiveBrowser(page);
  await beginLive(page);
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  // Choosing an area stays open while the greeting plays; the exam itself waits for the reply to finish.
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const action = page.getByRole('button', { name: 'Measure blood pressure' });
  await expect(action).toBeDisabled();
  await finishAudio(page);
  await expect(action).toBeEnabled();
});

test('a denied microphone keeps typing available when Voice is pressed', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await mockLiveBrowser(page);
  await beginLive(page);
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await expect(question).toBeVisible();
  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect(question).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /Microphone permission was denied/ })).toBeVisible();
  await expect(page.getByText('Listening', { exact: true })).not.toBeVisible();
  const orb = page.getByRole('button', { name: 'Voice', exact: true });
  await expect(orb).toHaveAttribute('data-state', 'error');
  await expect(orb).toHaveCSS('border-top-color', 'rgb(180, 35, 24)');
});

test('a granted microphone in the next consultation clears the unavailable notice', async ({ page }) => {
  await mockLiveBrowser(page);
  await beginLive(page, '/?role=student&engine=live');
  const notice = page.getByRole('alert').filter({ hasText: /Microphone permission was denied/ });
  await expect(notice).toBeVisible();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await page.evaluate(() => { (window as any).__live.allowed = true; });
  await page.getByRole('button', { name: 'View my stats' }).click();
  await page.getByRole('button', { name: 'Start next consultation' }).click();
  await page.getByRole('button', { name: 'Accept next patient', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(notice).toHaveCount(0);
});
