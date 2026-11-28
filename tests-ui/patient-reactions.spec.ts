import { expect, test, type Page } from '@playwright/test';
import type { PatientVoice } from '../src/voice/types';

declare global {
  interface Window {
    patient: PatientVoice;
    finishPlan: ((played: boolean) => void)[];
    channel: { readyState: string; onopen(): void; onmessage(message: { data: string }): void };
    sent: { type: string; response?: { instructions: string; metadata: Record<string, string> } }[];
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
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.getByText('My wrist hurts.', { exact: true })).toBeVisible();
  const planTab = page.getByRole('button', { name: 'Plan', exact: true });
  const explain = page.getByRole('button', { name: 'Explain the plan' });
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
  await expect(reply).toContainText('I need both hands for the trays.');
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
  await page.route('**/case-api/api/v1/sessions/nora', route => route.fulfill({ json: {
    session_id: 'nora', case: { id: 'wrist-fall', patient_name: 'Nora Weber', asset: { id: 'adult-exam', version: 1 } }, history: [],
  } }));
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  const explain = page.getByRole('button', { name: /Explain the plan|Retry patient reaction/i });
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

test('live mode without a connection shows the text fallback', async ({ page }) => {
  await mockRealtimeConnection(page);
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'End interview' }).click();
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('textbox', { name: 'Management & safety-netting' }).fill('Splint');
  await page.getByRole('button', { name: 'Explain the plan' }).click();
  await expect(page.locator('.plan-reactions')).toContainText(/live voice is unavailable/i);
  await expect(page.locator('.plan-reactions blockquote')).toContainText('How long would I wear that?');
});

async function mockRealtimeConnection(page: Page) {
  await page.route('**/api/session?*', route => route.fulfill({ json: { value: 'test', patient_session_id: 'session-a', instructions: 'Test patient' } }));
  await page.route('**/api/log', route => route.fulfill({ json: {} }));
  await page.route('https://api.openai.com/v1/realtime/calls', route => route.fulfill({ body: 'test-sdp' }));
  await page.addInitScript(() => {
    window.sent = [];
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { get: () => false });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => { throw new Error('No microphone'); } } });
    Object.defineProperty(window, 'RTCPeerConnection', { value: class {
      addTransceiver() {}
      createDataChannel() {
        return window.channel = Object.assign({} as Window['channel'], {
          readyState: 'open', send: (data: string) => window.sent.push(JSON.parse(data)), close() {},
        });
      }
      async createOffer() { return { sdp: 'test-offer' }; }
      async setLocalDescription() {}
      async setRemoteDescription() { window.channel.onopen(); }
      getSenders() { return []; }
      close() {}
    } });
  });
}

test('scripted speech queues behind the interview and confirms only exact, completed playback', async ({ page }) => {
  await mockRealtimeConnection(page);
  await page.route(/\/src\/App\.tsx(?:\?|$)/, route => route.fulfill({ contentType: 'text/javascript', body: `
    import { useRealtimePatient } from '/src/voice/useRealtimePatient.ts';
    export default function App() { window.patient = useRealtimePatient(); return null; }
  ` }));
  await page.goto('/');
  await page.waitForFunction(() => !!window.patient);
  await page.evaluate(() => window.patient.connect('wrist-fall'));
  const result = await page.evaluate(async () => {
    const emit = (type: string, fields: object) => window.channel.onmessage({ data: JSON.stringify({ type, ...fields }) });
    const requests = () => window.sent.filter(item => item.type === 'response.create');
    const lastMetadata = () => requests().at(-1)!.response!.metadata;
    const done = (id: string, metadata: object, audio = false) => emit('response.done', {
      response: { id, metadata, status: 'completed', output: audio ? [{ content: [{ type: 'audio' }] }] : [] },
    });
    const line = 'How long would I wear that?';
    const speak = () => window.patient.sendPlanReaction!('session-a', line);
    window.patient.sendExamReaction('session-a', { text: 'Ow, there.', pain_score: 8 });
    let confirmed: boolean | undefined;
    const queuedPlan = speak().then(played => { confirmed = played; });
    const beforeGreetingDone = requests().length;
    done('greeting', lastMetadata());
    const exam = requests().at(-1)!.response!;
    startAudio('exam', 'Ow, there.');
    const waitedForExam = requests().length === 2;
    emit('output_audio_buffer.stopped', { response_id: 'exam' });
    const plan = requests().at(-1)!.response!;
    function startAudio(id: string, text: string) {
      const metadata = lastMetadata();
      emit('response.created', { response: { id, metadata } });
      emit('output_audio_buffer.started', { response_id: id });
      emit('response.output_audio_transcript.done', { response_id: id, item_id: id + '-item', transcript: text });
      done(id, metadata, true);
    }
    startAudio('complete', line);
    await Promise.resolve();
    const waitedForBuffer = confirmed === undefined;
    emit('output_audio_buffer.stopped', { response_id: 'complete' });
    await queuedPlan;
    const cut = speak();
    startAudio('cut', line);
    emit('output_audio_buffer.cleared', { response_id: 'cut' });
    const changed = speak();
    startAudio('changed', line + ' More words.');
    emit('output_audio_buffer.stopped', { response_id: 'changed' });
    const silent = speak();
    done('silent', lastMetadata());
    const stale = window.patient.sendPlanReaction!('session-b', line);
    const pending = speak();
    window.patient.disconnect();
    return { beforeGreetingDone, waitedForExam, exam, plan, waitedForBuffer, confirmed,
      unsuccessful: await Promise.all([cut, changed, silent, stale, pending]) };
  });
  expect(result.beforeGreetingDone).toBe(1);
  expect(result.waitedForExam).toBe(true);
  expect(result.exam.instructions).toContain('breathe sharply once');
  expect(result.plan).toMatchObject({ input: [], tool_choice: 'none', metadata: { purpose: 'system' } });
  expect(result.plan.instructions).toContain('"How long would I wear that?"');
  expect(result.waitedForBuffer && result.confirmed).toBe(true);
  expect(result.unsuccessful).toEqual([false, false, false, false, false]);
  expect(await page.evaluate(() => window.patient.log.map(event => event.speaker))).toEqual(['system', 'system', 'system', 'system']);
});

test('the closing card distinguishes queued, interrupted, played and unavailable live voice', async ({ page }) => {
  await mockRealtimeConnection(page);
  await page.route('**/case-api/api/v1/sessions/session-a', route => route.fulfill({ json: {
    session_id: 'session-a', case: { id: 'wrist-fall', patient_name: 'Nora Weber', asset: { id: 'adult-exam', version: 1 } },
    opening: { text: 'My wrist hurts.' }, history: [],
  } }));
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const interviewTab = page.getByRole('button', { name: 'Talk', exact: true });
  const planTab = page.getByRole('button', { name: 'Plan', exact: true });
  await expect(page.getByRole('button', { name: 'End interview' })).toBeVisible();
  // The live hook requests a microphone only after Begin and uses text when the simulated device denies access.
  await expect(page.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name: 'Your question to the patient' })).toBeEnabled();
  await planTab.click();
  const management = page.getByRole('textbox', { name: 'Management & safety-netting' });
  await management.fill('Splint the wrist.');
  await page.getByRole('button', { name: /explain the plan/i }).click();
  const review = page.getByRole('button', { name: /finish and view debrief/i });
  const result = page.locator('.plan-reactions');
  await expect(result).toContainText('Waiting for Nora');
  await expect(review).toBeDisabled();
  await page.evaluate(() => window.channel.onmessage({ data: JSON.stringify({
    type: 'response.done', response: { id: 'greeting', status: 'completed', output: [] },
  }) }));
  for (const [id, end] of [['interrupted', 'cleared'], ['finished', 'stopped']]) {
    if (id === 'finished') await page.getByRole('button', { name: 'Retry patient reaction' }).click();
    await page.evaluate(({ id, end }) => {
      const metadata = window.sent.filter(e => e.type === 'response.create').at(-1)!.response!.metadata;
      const emit = (type: string, fields: object) => window.channel.onmessage({ data: JSON.stringify({ type, ...fields }) });
      emit('response.created', { response: { id, metadata } });
      emit('output_audio_buffer.started', { response_id: id });
      emit('response.output_audio_transcript.done', { response_id: id, item_id: id, transcript: 'How long would I wear that?' });
      emit('response.done', { response: { id, status: 'completed', metadata, output: [{ content: [{ type: 'audio' }] }] } });
      emit('output_audio_buffer.' + end, { response_id: id });
    }, { id, end });
    await expect(result).toContainText(id === 'interrupted' ? 'Voice playback could not be confirmed' : 'Played in the live consultation.');
    await expect(review).toBeEnabled();
  }
  await interviewTab.click();
  await page.getByRole('button', { name: 'End interview' }).click();
  await planTab.click();
  await expect(management).toHaveValue('Splint the wrist.');
  await management.fill('Review the wrist again.');
  await page.getByRole('button', { name: /explain the plan/i }).click();
  await expect(result).toContainText('Live voice is unavailable');
  await expect(review).toBeEnabled();
});

test('exam actions wait for the patient to finish speaking', async ({ page }) => {
  await mockRealtimeConnection(page);
  await page.route('**/case-api/api/v1/sessions/session-a', route => route.fulfill({ json: {
    session_id: 'session-a', case: { id: 'wrist-fall', patient_name: 'Nora Weber', asset: { id: 'adult-exam', version: 1 } },
    opening: { text: 'My wrist hurts.' }, history: [],
  } }));
  await page.route('**/exam-options', route => route.fulfill({ json: { options: [
    { region: 'arms', id: 'blood-pressure', label: 'Measure blood pressure' },
  ] } }));
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const action = page.getByRole('button', { name: 'Measure blood pressure' });
  await expect(action).toBeEnabled();
  await page.evaluate(() => window.channel.onmessage({ data: JSON.stringify({ type: 'output_audio_buffer.started', response_id: 'greeting' }) }));
  await expect(action).toBeDisabled();
  await page.evaluate(() => window.channel.onmessage({ data: JSON.stringify({ type: 'output_audio_buffer.stopped', response_id: 'greeting' }) }));
  await expect(action).toBeEnabled();
});

test('a denied microphone keeps typing available when Voice is pressed', async ({ page }) => {
  await mockRealtimeConnection(page);
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await expect(question).toBeVisible();
  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect(question).toBeVisible();
  await expect(page.getByText(/Microphone unavailable/)).toBeVisible();
  await expect(page.getByText('Listening', { exact: true })).toHaveCount(0);
});

test('a granted microphone in the next consultation clears the unavailable notice', async ({ page }) => {
  await page.route('**/api/session?*', route => route.fulfill({ json: { value: 'test', patient_session_id: 'session-a', instructions: 'Test patient' } }));
  await page.route('**/api/log', route => route.fulfill({ json: {} }));
  await page.route('https://api.openai.com/v1/realtime/calls', route => route.fulfill({ body: 'test-sdp' }));
  await page.addInitScript(() => {
    window.sent = [];
    (window as unknown as { micAllowed: boolean }).micAllowed = false;
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { get: () => false });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => {
      if (!(window as unknown as { micAllowed: boolean }).micAllowed) throw new Error('No microphone');
      const track = { enabled: true, stop() {} };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    } } });
    Object.defineProperty(window, 'RTCPeerConnection', { value: class {
      addTransceiver() {}
      addTrack() {}
      createDataChannel() {
        return window.channel = Object.assign({} as Window['channel'], {
          readyState: 'open', send: (data: string) => window.sent.push(JSON.parse(data)), close() {},
        });
      }
      async createOffer() { return { sdp: 'test-offer' }; }
      async setLocalDescription() {}
      async setRemoteDescription() { window.channel.onopen(); }
      getSenders() { return []; }
      close() {}
    } });
  });
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect(page.getByText(/Microphone unavailable/)).toBeVisible();
  await page.getByRole('button', { name: 'End interview' }).click();
  await page.evaluate(() => { (window as unknown as { micAllowed: boolean }).micAllowed = true; });
  await page.getByRole('button', { name: 'New consultation' }).click();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/Microphone unavailable/)).toHaveCount(0);
});
