import { expect, test, type Page } from '@playwright/test';
import { monoPcmWav } from '../server/patient/wav.js';
import { startConsultation } from './helpers/studentFlow';

// The video patient flow with the test-signal provider: no service, no cost. The real voice bridge and case session
// answer; the avatar endpoints and speech are routed so the reply has real audio of a known length.
test.use({
  launchOptions: async ({ launchOptions }, use) => {
    await use({ ...launchOptions, args: [...launchOptions.args ?? [], '--disable-webgl', '--autoplay-policy=no-user-gesture-required'] });
  },
});
test.skip(['gemini', 'local'].includes(process.env.TEST_VOICE_PROVIDER ?? ''), 'Uses the stubbed OpenAI speech route');

const tone = (seconds: number) => {
  const rate = 16000;
  const pcm = Buffer.alloc(rate * seconds * 2);
  for (let index = 0; index < rate * seconds; index++) pcm.writeInt16LE(Math.round(Math.sin(index / 8) * 6000), index * 2);
  return monoPcmWav(pcm, rate);
};

async function setUp(page: Page, { idle = 180, seconds = 1.2, keyed = false } = {}) {
  const sessions: string[] = [];
  const ended: string[] = [];
  await page.context().route('**/api/avatar', route => route.fulfill({ json: { provider: 'fake', max_seconds: 900, idle_seconds: idle } }));
  await page.context().route('**/api/avatar/sessions', route => {
    const id = `avatar-${sessions.length + 1}`;
    sessions.push(id);
    return route.fulfill({ status: 201, json: { id, provider: 'fake', keyed, max_seconds: 900, idle_seconds: idle } });
  });
  await page.context().route('**/api/avatar/sessions/*/end', route => {
    ended.push(route.request().url().split('/').at(-2)!);
    return route.fulfill({ status: 204, body: '' });
  });
  await page.route(/\/api\/voice\/[^/]+\/speech\//, route => route.fulfill({ contentType: 'audio/wav', body: tone(seconds) }));
  await page.route(/\/api\/v1\/sessions\//, route => route.fulfill({ status: 404, json: { detail: 'Session not found' } }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      throw new DOMException('Denied by the test', 'NotAllowedError');
    } });
  });
  await page.goto('/?role=student&engine=live&patient=wrist-fall');
  await startConsultation(page);
  return { sessions, ended };
}

const status = (page: Page) => page.locator('.avatar-status');
const ask = async (page: Page, text: string) => {
  const keyboard = page.getByRole('textbox', { name: 'Your question to the patient' });
  await keyboard.fill(text);
  await keyboard.press('Enter');
};
const avatarAudio = (page: Page) => page.evaluate(() => {
  const audio = document.querySelector<HTMLAudioElement>('.avatar-layer audio')!;
  return { src: audio.src, paused: audio.paused, ended: audio.ended };
});

test('the video fades in over the 3D patient and says the reply in the patient voice', async ({ page }) => {
  const { sessions } = await setUp(page);
  await expect(page.locator('.avatar-layer')).toHaveAttribute('data-showing', 'true');
  await expect(page.locator('.portrait-stage')).toHaveClass(/has-video/);
  await expect(status(page)).toHaveText('Video test signal');
  expect(sessions).toEqual(['avatar-1']);
  // The opening line waits for the video to connect, so the face says it rather than the speakers over a still face.
  await expect.poll(async () => (await avatarAudio(page)).src, { timeout: 10000 }).toMatch(/^blob:/);
  // The video is muted; its voice is the separate audio element, playing the voice server's audio for the line.
  expect(await page.locator('.avatar-layer video').evaluate((video: HTMLVideoElement) => video.muted)).toBe(true);

  await ask(page, 'What were you doing just before you put your hand out?');
  const latest = page.locator('.scene-line .current-utterance');
  await expect(latest).toContainText('wet steps');
  await expect.poll(async () => (await avatarAudio(page)).src).toMatch(/^blob:/);
  await expect.poll(async () => (await avatarAudio(page)).ended, { timeout: 10000 }).toBe(true);
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' }).locator('.transcript-line.patient').last()).not.toContainText('interrupted');
});

test('a new question cuts the video patient off, as it does the audio voice', async ({ page }) => {
  await setUp(page, { seconds: 6 });
  await expect(status(page)).toHaveText('Video test signal');
  await ask(page, 'What were you doing just before you put your hand out?');
  await expect.poll(async () => (await avatarAudio(page)).paused, { timeout: 10000 }).toBe(false);
  await expect(status(page)).toHaveText('Video test signal');
  await ask(page, 'Where do you work?');
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  const lines = page.getByRole('dialog', { name: 'Transcript' }).locator('.transcript-line.patient');
  await expect(lines.filter({ hasText: 'wet steps' })).toContainText('interrupted');
});

test('one drop reconnects; a second falls back to the 3D patient and audio, with a retry', async ({ page }) => {
  const { sessions, ended } = await setUp(page);
  await expect(status(page)).toHaveText('Video test signal');
  await page.evaluate(() => (window as any).__fakeAvatar.end('dropped'));
  await expect.poll(() => sessions.length).toBe(2);
  await expect(status(page)).toHaveText('Video test signal');
  expect(ended).toContain('avatar-1');

  await page.evaluate(() => (window as any).__fakeAvatar.end('dropped'));
  await expect(status(page)).toContainText('Video unavailable · audio continues');
  await expect(page.locator('.portrait-stage')).not.toHaveClass(/has-video/);
  expect(ended).toContain('avatar-2');
  // The consultation goes on with the patient's normal voice.
  await ask(page, 'What were you doing just before you put your hand out?');
  await expect(page.locator('.scene-line .current-utterance')).toContainText('wet steps');

  await page.getByRole('button', { name: 'Retry video' }).click();
  await expect(status(page)).toHaveText('Video test signal');
  expect(sessions).toHaveLength(3);
});

test('inactivity ends the paid session until the student resumes it', async ({ page }) => {
  const { sessions, ended } = await setUp(page, { idle: 2 });
  await expect(status(page)).toContainText('Video paused while idle', { timeout: 8000 });
  expect(ended).toEqual(['avatar-1']);
  await expect(page.locator('.portrait-stage')).not.toHaveClass(/has-video/);
  await page.getByRole('button', { name: 'Resume video' }).click();
  await expect.poll(() => sessions.length).toBe(2);
  // Still idle, so the resumed session ends the same way.
  await expect.poll(() => ended, { timeout: 8000 }).toEqual(['avatar-1', 'avatar-2']);
});

test('leaving the Talk view and leaving the page end the paid session', async ({ page }) => {
  const { sessions, ended } = await setUp(page);
  await expect(status(page)).toHaveText('Video test signal');
  // A quick look at the exam keeps the video; returning needs no new session.
  const phases = page.getByRole('navigation', { name: 'Consultation phases' });
  await phases.getByRole('button', { name: 'Examine', exact: true }).click();
  await phases.getByRole('button', { name: 'Talk', exact: true }).click();
  await expect(status(page)).toHaveText('Video test signal');
  expect(sessions).toEqual(['avatar-1']);
  expect(ended).toEqual([]);
  // Leaving the page: the end goes out as a beacon, which the browser still sends while the page unloads.
  // Playwright can't observe requests from an unloading page, so the test fires pagehide on the live page.
  await page.evaluate(() => {
    const send = navigator.sendBeacon.bind(navigator);
    (window as any).beacons = [];
    navigator.sendBeacon = (url, data) => { (window as any).beacons.push(String(url)); return send(url, data); };
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
  });
  expect(await page.evaluate(() => (window as any).beacons)).toEqual(['/api/avatar/sessions/avatar-1/end']);
  await expect.poll(() => ended).toEqual(['avatar-1']);
});

test('the provider closing the session offers a reconnect instead of reconnecting by itself', async ({ page }) => {
  const { sessions } = await setUp(page);
  await expect(status(page)).toHaveText('Video test signal');
  await page.evaluate(() => (window as any).__fakeAvatar.end('ended'));
  await expect(status(page)).toContainText('Video session ended');
  await page.waitForTimeout(500);
  expect(sessions).toHaveLength(1);
  await page.getByRole('button', { name: 'Reconnect video' }).click();
  await expect(status(page)).toHaveText('Video test signal');
  expect(sessions).toHaveLength(2);
});

test('a keyed video drops its green screen so the patient stands in the room', async ({ page }) => {
  await setUp(page, { keyed: true });
  await expect(page.locator('.avatar-layer')).toHaveAttribute('data-keyed', 'true');
  await expect(page.locator('.avatar-layer canvas')).toBeVisible();
  await expect(page.locator('.avatar-layer video')).toHaveCSS('opacity', '0');
  // A blank canvas is also transparent. Wait for the keyed corner and the patient in the same frame.
  await expect.poll(() => page.locator('.avatar-layer canvas').evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    const alpha = (x: number, y: number) => context.getImageData(canvas.width * x, canvas.height * y, 1, 1).data[3];
    return [alpha(.03, .03), alpha(.5, .6)];
  })).toEqual([0, 255]);
});
