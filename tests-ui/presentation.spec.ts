import { test, expect } from '@playwright/test';
import { startConsultation, finishConsultation } from './helpers/studentFlow';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use({ ...voiceBrowser, permissions: ['microphone'] });
test('push-to-talk encounter continues offline through the report after transcription disconnects', async ({ page }) => {
  test.skip(process.env.TEST_PRESENTATION !== '1', 'Run with TEST_PRESENTATION=1');
  await page.route('https://api.openai.com/v1/realtime/calls', route => route.fulfill({ body: 'test SDP' }));
  // A speech outage must reveal the answer even if playback cannot start.
  let speechRequests = 0;
  await page.route('**/api/voice/*/speech/**', route => { speechRequests++; return route.fulfill({ status: 502 }); });
  const answers: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/answer_student')) answers.push(request.postDataJSON().text);
  });
  await page.addInitScript(() => {
    let hasSamples = false;
    class Channel extends EventTarget {
      readyState = 'open';
      onmessage?: (event: MessageEvent) => void;
      emit(data: object) { this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data) })); }
      send(data: string) {
        const event = JSON.parse(data);
        if (event.type === 'input_audio_buffer.append') hasSamples ||= /[^\x00]/.test(atob(event.audio));
        if (event.type !== 'input_audio_buffer.commit' || !hasSamples) return;
        queueMicrotask(() => {
          this.emit({ type: 'input_audio_buffer.committed', item_id: 'first' });
          this.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'first', transcript: 'Where does it hurt?' });
        });
      }
      close() { this.readyState = 'closed'; }
    }
    const channel = new Channel();
    class Peer {
      addTransceiver() {}
      createDataChannel() { return channel; }
      async createOffer() { return { sdp: 'test SDP' }; }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      close() { channel.close(); }
    }
    Object.defineProperty(window, 'RTCPeerConnection', { value: Peer });
    Object.assign(window, { hasMicSamples: () => hasSamples, transcriptionFailure: () => channel.emit({ type: 'error', error: { code: 'insufficient_quota' } }) });
  });
  await page.goto('/?role=student&engine=live&patient=wrist-fall');
  await startConsultation(page);
  const talk = page.getByRole('button', { name: 'Hold to talk' });
  await expect(talk).toBeEnabled();
  const encounterUrl = new URL(page.url()).pathname;
  await talk.focus();
  await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => (window as Window & { hasMicSamples(): boolean }).hasMicSamples())).toBe(true);
  await page.keyboard.up('Space');
  await expect.poll(() => answers).toEqual(['Where does it hurt?']);
  await expect(page.locator('.scene-line .current-utterance:visible')).toContainText(/wrist|thumb/i);
  await page.evaluate(() => (window as Window & { transcriptionFailure(): void }).transcriptionFailure());
  await expect(page.getByRole('button', { name: 'Retry microphone' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue in Case text' }).click();
  const offline = page.getByRole('region', { name: 'Interview with your patient' }).getByText('Case text · offline');
  await expect(offline).toBeVisible();
  const beforeOffline = speechRequests;
  await page.getByRole('textbox', { name: 'Your question to the patient' }).fill('How did it happen?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.scene-line .current-utterance:visible')).toContainText(/slip|fell|step/i);
  expect(new URL(page.url()).pathname).toBe(encounterUrl);
  await page.reload();
  await expect(offline).toBeVisible();
  await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name: /Prescribe/i }).click();
  await finishConsultation(page);
  await expect(page.getByRole('heading', { name: 'Consultation report card' })).toBeVisible();
  expect(speechRequests).toBe(beforeOffline);
});
