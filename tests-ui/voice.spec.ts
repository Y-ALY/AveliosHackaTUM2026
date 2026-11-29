import { finishConsultation, startConsultation } from './helpers/studentFlow';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { LogEvent } from '../src/voice/types';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

test('mocked WebRTC reaches the real voice bridge, case session and speech route', async ({ page }) => {
  test.skip(['gemini', 'local'].includes(process.env.TEST_VOICE_PROVIDER ?? ''), 'Requires the OpenAI provider');
  // A separately configured direct case proxy can point to a different in-memory store.
  await page.route(/\/api\/v1\/sessions\//, route => route.fulfill({ status: 404, json: { detail: 'Session not found' } }));
  await page.addInitScript(() => {
    const state = {
      denied: true,
      open: false,
      output: [] as { input: string; instructions: string; voice: string }[],
      sent: [] as Record<string, unknown>[],
      channel: undefined as unknown as RTCDatagram,
      currentAudio: undefined as unknown as TestAudio,
    };
    class RTCDatagram extends EventTarget {
      readyState = 'open';
      onmessage?: (event: MessageEvent) => void;
      onclose?: () => void;
      send(data: string) { state.sent.push(JSON.parse(data)); }
      close() { this.readyState = 'closed'; this.onclose?.(); }
      emit(data: object) { this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data) })); }
    }
    class TestPeer {
      channel = new RTCDatagram();
      addTransceiver() {}
      createDataChannel() { state.channel = this.channel; return this.channel; }
      async createOffer() { return { type: 'offer', sdp: 'test SDP' }; }
      async setLocalDescription() {}
      async setRemoteDescription() { state.open = true; }
      close() { state.open = false; }
    }
    class TestAudio {
      src = '';
      onplaying?: () => void;
      onended?: () => void;
      onerror?: () => void;
      interrupted = false;
      async play() {
        const response = await fetch(this.src);
        if (!response.ok) throw new Error('Speech not served');
        const sample = await response.json();
        if (this.interrupted) return;
        state.output.push(sample);
        this.onplaying?.();
        state.currentAudio = this;
      }
      pause() { this.interrupted = true; }
      finish() { this.onended?.(); }
      removeAttribute() {}
      load() {}
    }
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (url, options) => String(url) === 'https://api.openai.com/v1/realtime/calls'
      ? Promise.resolve(new Response('test SDP answer')) : nativeFetch(url, options);
    Object.defineProperty(window, 'RTCPeerConnection', { value: TestPeer });
    Object.defineProperty(window, 'Audio', { value: TestAudio });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      if (state.denied) throw new DOMException('Denied by the test', 'NotAllowedError');
      const tracks = [{ enabled: true, stop() {} }];
      return { getTracks: () => tracks, getAudioTracks: () => tracks };
    } });
    Object.assign(window, { __voiceTest: state });
  });
  await page.goto('/?role=student&engine=live&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.getByRole('alert').filter({ hasText: /Microphone permission was denied/ })).toBeVisible();
  const keyboard = page.getByRole('textbox', { name: 'Your question to the patient' });
  await keyboard.fill('What were you doing just before you put your hand out?');
  await keyboard.press('Enter');
  // The scene shows the patient's latest line: the Talk dialogue box or the Examine reaction.
  const latest = page.locator('.scene-line .current-utterance:visible, .exam-reply:visible').last();
  await expect(latest).toContainText('wet steps');
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.output.at(-1)?.input)).toContain('wet steps');

  await page.evaluate(() => { (window as any).__voiceTest.denied = false; });
  await page.getByRole('button', { name: 'Retry microphone' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.open)).toBe(true);
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name: 'Examine', exact: true }).click();
  await page.evaluate(() => (window as any).__voiceTest.currentAudio.finish());
  await page.getByRole('group', { name: 'Body areas' }).getByRole('button', { name: 'Arms' }).click();
  await page.getByLabel('Spot').selectOption('right-wrist');
  await page.getByRole('button', { name: 'Ask about this spot' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Next question refers to: Right wrist' })).toBeVisible();
  const findingsButton = page.getByRole('button', { name: /^View exam findings/ });
  const requests: object[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/answer_student')) requests.push(request.postDataJSON());
  });

  const utter = async (id: string, text: string) => {
    await page.evaluate(({ id, text }) => {
      const channel = (window as any).__voiceTest.channel;
      channel.emit({ type: 'input_audio_buffer.speech_started', item_id: id });
      channel.emit({ type: 'conversation.item.input_audio_transcription.delta', item_id: id, delta: text.slice(0, 10) });
      channel.emit({ type: 'input_audio_buffer.speech_stopped', item_id: id });
      channel.emit({ type: 'input_audio_buffer.committed', item_id: id });
      channel.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript: text });
      channel.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript: text });
    }, { id, text });
  };

  await utter('spot-utterance', 'Does it hurt there?');
  await expect(latest).toContainText('Yes, it hurts there.');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toHaveProperty('selection_id');
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.output.at(-1)?.input)).toContain('Yes, it hurts there.');
  await expect(findingsButton).toContainText('0');

  await page.evaluate(() => (window as any).__voiceTest.currentAudio.finish());
  await page.getByRole('button', { name: 'Extend the wrist here' }).click();
  await expect(findingsButton).toContainText('1');
  const examLine = 'Oof, it gets sharp when I bend it back like that.';
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.output.at(-1))).toMatchObject({
    input: examLine, instructions: expect.stringContaining('Tighten your voice'),
  });
  await utter('exam-utterance', 'How much did that hurt?');
  await expect(latest).toContainText('About a six.');
  expect(requests).toHaveLength(2);
  expect(requests[1]).toHaveProperty('exam_event_id');
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.output.at(-1)?.instructions)).toContain('steady, conversational pace');
  expect(await page.evaluate(() => (window as any).__voiceTest.sent)).toEqual([]);

  await page.getByRole('checkbox', { name: 'Push to talk' }).check();
  await page.locator('.ptt-button:visible').press('Space');
  const orb = page.getByRole('button', { name: 'Voice', exact: true });
  await expect(orb).toHaveAttribute('data-state', 'interrupted');
  await expect(orb).toHaveCSS('border-top-style', 'dotted');
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.sent.filter((event: { type: string }) =>
    event.type === 'input_audio_buffer.commit').length)).toBe(1);
  await page.evaluate(() => {
    const channel = (window as any).__voiceTest.channel;
    const item_id = 'push-to-talk-utterance';
    channel.emit({ type: 'input_audio_buffer.committed', item_id });
    channel.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id,
      transcript: 'What were you doing just before you put your hand out?' });
  });
  await expect(latest).toContainText('wet steps');
  expect(requests).toHaveLength(3);
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.output.at(-1)?.input)).toContain('wet steps');

  // The Transcript keeps the delivery state of every line, including the reply cut off by a new question.
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  const transcript = page.getByRole('dialog', { name: 'Transcript' }).locator('.transcript-line.patient');
  await expect(transcript.filter({ hasText: examLine })).toContainText('interrupted');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const diagnosis = page.getByRole('textbox', { name: 'Working diagnosis & alternatives' });
  await diagnosis.fill('Working diagnosis entered during the conversation.');
  await page.getByRole('checkbox', { name: 'Push to talk' }).uncheck();
  const advice = 'I think your wrist may be injured. We will arrange an X-ray.';
  const answer = page.waitForResponse(response => response.url().endsWith('/answer_student') && response.ok());
  await utter('plan-advice', advice);
  const approved = (await (await answer).json()).reply.text;
  await expect.poll(() => page.evaluate(() => (window as any).__voiceTest.output.at(-1)?.input)).toBe(approved);
  await page.evaluate(() => (window as any).__voiceTest.currentAudio.finish());
  await expect(page.locator('.plan-patient-reply')).toHaveText(approved);
  await expect(diagnosis).toHaveValue('Working diagnosis entered during the conversation.');
  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  await page.getByRole('button', { name: 'End interview' }).click();
  await page.evaluate(() => (window as any).__voiceTest.channel.emit({
    type: 'conversation.item.input_audio_transcription.completed', item_id: 'stale', transcript: 'This must be dropped.',
  }));
  expect(requests).toHaveLength(4);

  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  const evaluation = page.waitForRequest(request => request.url().endsWith('/case/evaluation'));
  await finishConsultation(page);
  await page.getByText('View transcript', { exact: true }).click();
  const report = page.getByRole('region', { name: 'Transcript', exact: true });
  await expect(report).toContainText(advice);
  const repeated = report.locator('p').filter({ hasText: 'What were you doing just before you put your hand out?' });
  await expect(repeated).toHaveCount(2);
  await expect(repeated.first()).not.toContainText('Patient audio was still playing');
  await expect(repeated.last()).toContainText('Patient audio was still playing');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my session (JSON)' }).click();
  const saved = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  const refs = (await evaluation).postDataJSON().transcript_refs;
  const evaluatedPatients = refs.filter((ref: { speaker: string }) => ref.speaker === 'patient').map((ref: { sequence: number }) => ref.sequence);
  const heard = (saved.log as LogEvent[]).filter(event => event.speaker === 'patient' && event.delivery === 'played').map(event => event.caseSequence);
  expect(evaluatedPatients).toEqual(heard);
  const mechanisms = (saved.log as LogEvent[]).filter(e => e.speaker === 'patient' && e.text.includes('wet steps'));
  expect(mechanisms).toMatchObject([
    { delivery: 'played', factsRevealed: ['mechanism'] },
    { delivery: 'cut_off', factsRevealed: [] },
  ]);
});

test('live voice resumes the existing encounter on refresh and waits for a microphone gesture', async ({ page }) => {
  test.skip(['gemini', 'local'].includes(process.env.TEST_VOICE_PROVIDER ?? ''), 'Uses the OpenAI voice fixture');
  await page.addInitScript(() => {
    let microphoneRequests = 0;
    Object.assign(window, { microphoneRequests: () => microphoneRequests });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      microphoneRequests++;
      throw new DOMException('Denied by the test', 'NotAllowedError');
    } });
    Object.defineProperty(window, 'Audio', { value: class {
      onplaying?: () => void;
      onended?: () => void;
      async play() {
        this.onplaying?.();
        queueMicrotask(() => this.onended?.());
      }
      pause() {}
      removeAttribute() {}
      load() {}
    } });
  });
  const created: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/voice/encounters')) created.push(request.url());
  });
  await page.goto('/student?engine=live&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.getByRole('alert').filter({ hasText: /Microphone permission was denied/ })).toBeVisible();
  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  await input.fill('What were you doing just before you put your hand out?');
  await input.press('Enter');
  const patient = page.locator('.scene-line .current-utterance:visible');
  await expect(patient).toContainText('wet steps');
  const encounter = page.url();

  await page.reload();
  await expect(patient).toContainText('wet steps');
  await expect(page.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const micRequests = () => page.evaluate(() => (window as Window & { microphoneRequests(): number }).microphoneRequests());
  expect(await micRequests()).toBe(0);
  expect(page.url()).toBe(encounter);
  const answer = page.waitForResponse(response => response.url().endsWith('/answer_student'));
  await input.fill('Where exactly does it hurt?');
  await input.press('Enter');
  const response = await answer;
  expect(response.ok()).toBe(true);
  expect(response.url()).toContain(new URL(encounter).pathname.split('/')[3]);
  expect(response.request().postDataJSON().delivered_sequences).toContain(1);
  expect(created).toHaveLength(1);

  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect.poll(micRequests).toBe(1);
});

test('Gemini captures a held question and plays the grounded patient reply', async ({ page, context }) => {
  test.skip(process.env.TEST_VOICE_PROVIDER !== 'gemini', 'Requires the Gemini provider');
  await context.grantPermissions(['microphone']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&patient=wrist-fall');
  await startConsultation(page);
  const talk = page.getByRole('button', { name: 'Hold to talk' });
  // The fake microphone and audio worklet can take longer than the default five-second assertion.
  await expect(talk).toBeEnabled({ timeout: 15000 });
  const transcription = page.waitForResponse(response => response.url().endsWith('/recording'));
  const speech = page.waitForResponse(response => /\/speech\/1\/1$/.test(response.url()));
  await talk.focus();
  await page.keyboard.down('Space');
  await expect(page.getByRole('button', { name: /Talking/ })).toBeVisible();
  await page.waitForTimeout(600); // Capture audio frames from Chromium's fake microphone.
  await page.keyboard.up('Space');
  expect((await transcription).ok()).toBe(true);
  const latest = page.locator('.scene-line .current-utterance:visible');
  await expect(latest).toContainText('wet steps');
  const audio = await speech;
  expect(audio.headers()['content-type']).toBe('audio/wav');
  expect((await audio.body()).subarray(0, 4).toString()).toBe('RIFF');
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' }).locator('.transcript-line.patient').last()).not.toContainText(/audio pending|text only|interrupted/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'End interview' }).click();
});
