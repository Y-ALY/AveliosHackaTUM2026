import { expect, test } from '@playwright/test';
import { choosePatient } from './helpers/entry';
import { PerspectiveCamera, Vector3 } from 'three';
import manifest from '../assets/manifest.json' with { type: 'json' };
import ankle from '../backend/landmarks/ankle-twist-v2.json' with { type: 'json' };
import { patientExpression } from '../src/encounter/patientExpression';
import type { LogEvent } from '../src/voice/types';

test('an older case session keeps the current interview portrait and uses its calibrated exam model', async ({ page }) => {
  await page.route('**/api/v1/sessions', route => route.continue({
    postData: { ...route.request().postDataJSON(), case_version: 1 },
  }));
  const models: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.resourceType() === 'fetch' && url.pathname.endsWith('.glb')) models.push(url.pathname);
  });
  await page.goto('/?engine=local&patient=ankle-twist');
  const sessionLoaded = page.waitForResponse(response => /\/api\/v1\/sessions\/[\w-]+$/.test(response.url()));
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  expect((await (await sessionLoaded).json()).case.asset.version).toBe(1);
  const face = page.getByRole('img', { name: /face view of Lena/ });
  await expect(face).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  await expect(face).toHaveAttribute('aria-busy', 'false');
  expect(new Set(models)).toEqual(new Set(['/assets/lena-exam-v2.glb']));

  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(page.getByRole('group', { name: /full body view of Lena/ })).toHaveAttribute('aria-busy', 'false');
  expect(models.at(-1)).toBe('/assets/lena-exam-v1.glb');
});

test('portrait follows confirmed trust, reluctance and case-authored exam reactions', () => {
  const base: LogEvent = { turn: 1, t: 0, speaker: 'system', text: '' };
  const guarded = { ...base, trustAfter: 45 };
  expect(patientExpression([])).toBe('neutral');
  expect(patientExpression([{ ...base, trustAfter: 35 }])).toBe('withdrawn');
  expect(patientExpression([guarded, base])).toBe('guarded');
  expect(patientExpression([guarded, { ...base, trustAfter: 53 }])).toBe('open');
  expect(patientExpression([{ ...base, trustAfter: 65 }])).toBe('relaxed');
  expect(patientExpression([{ ...guarded, feedbackFlag: 'reluctance_after_blame' }])).toBe('distressed');
  expect(patientExpression([{ ...base, trustAfter: 50, feedbackFlag: 'possible_blame' }])).toBe('neutral');
  expect(patientExpression([guarded], { expression: 'concerned' })).toBe('distressed');
  expect(patientExpression([guarded], { expression: 'wince', pain_score: 6 })).toBe('wince');
  expect(patientExpression([guarded], { expression: 'wince', pain_score: 7 })).toBe('distressed');
  expect(patientExpression([guarded], { expression: 'neutral' })).toBe('guarded');
  expect(patientExpression([{ ...base, trustAfter: 50, text: 'Stop complaining. Where does it hurt?' }])).toBe('annoyed');
  expect(patientExpression([{ ...base, trustAfter: 50, text: 'I am sorry I was rude.' }])).toBe('open');
  expect(patientExpression([{ ...base, trustAfter: 50, text: 'Did somebody tell you “stop complaining”?' }])).toBe('neutral');
});

test('palpating the injured ankle shows a wince, then returns to rest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?engine=local');
  await choosePatient(page, 'Lena Ortiz');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toBeVisible();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  const body = page.getByRole('group', { name: /full body view of Lena/ });
  await expect(body).toHaveAttribute('aria-busy', 'false');
  const canvas = body.locator('canvas');
  const { width, height } = (await canvas.boundingBox())!;
  const preset = manifest.assets.find(asset => asset.id === ankle.asset.id && asset.version === 2)!.cameras.body;
  const camera = new PerspectiveCamera(preset.fov_degrees, width / height, .025, 20);
  camera.position.fromArray(preset.position);
  camera.lookAt(new Vector3().fromArray(preset.target));
  camera.updateMatrixWorld();
  const site = ankle.regions.find(region => region.finding_id === 'left-lateral-ankle-press')!;
  const pixel = new Vector3().fromArray(site.center).project(camera);
  await canvas.click({ position: { x: width * (1 + pixel.x) / 2, y: height * (1 - pixel.y) / 2 } });
  await page.getByRole('button', { name: 'Palpate here' }).click();
  await expect(body).toHaveAccessibleDescription(/wince/);
  await page.getByRole('button', { name: /^Exam findings/ }).click();
  await expect(page.locator('.findings-list article')).toContainText('left ankle');
  await expect(body).toHaveAccessibleDescription(/neutral/);
});

test('acknowledging a stated concern opens the portrait in a case-text interview', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Exercise the same local trust fallback used during an offline demonstration.
  await page.route('**/api/trust', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toBeVisible();
  const face = page.getByRole('img', { name: /face view of Nora/ });
  await expect(face).toHaveAccessibleDescription(/neutral/);
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('What have you had trouble with?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('lifting trays');
  await question.fill("You're worried about lifting trays at work. Did I get that right?");
  await question.press('Enter');
  await expect(face).toHaveAccessibleDescription(/open/);
});

test('a dismissive question changes the rendered portrait and an apology softens it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/trust', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const face = page.getByRole('img', { name: /face view of Nora/ });
  await expect(face).toHaveAttribute('aria-busy', 'false');
  const canvas = face.locator('canvas');
  const before = await canvas.screenshot();
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill('Stop complaining. Where does it hurt?');
  await question.press('Enter');
  await expect(face).toHaveAccessibleDescription(/annoyed/);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  await expect(page.getByRole('status').filter({ hasText: 'Ready for your question' })).toBeVisible();
  await question.fill("I'm sorry I was rude. When did it start?");
  await question.press('Enter');
  await expect(face).toHaveAccessibleDescription(/open/);
});

test('the hidden meter keeps tracking trust across Talk and Examine', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/trust', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const toggle = page.getByRole('button', { name: 'Trust meter' });
  const meter = page.getByRole('meter', { name: 'Patient trust' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(meter).toBeHidden();
  await toggle.click();
  await expect(meter).toHaveAttribute('value', '50');
  await toggle.click();

  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  const ready = page.getByRole('status').filter({ hasText: 'Ready for your question' });
  for (const text of ['Stop complaining.', 'Would you go out with me?', 'Tell me a joke.']) {
    await question.fill(text);
    await question.press('Enter');
    await expect(ready).toBeVisible();
  }
  await expect(meter).toBeHidden();
  await toggle.click();
  await expect(meter).toHaveAttribute('aria-valuetext', 'withdrawn, 35 out of 100');
  await expect(page.getByRole('img', { name: /face view of Nora/ })).toHaveAccessibleDescription(/withdrawn/);

  await question.fill('What happened?');
  await question.press('Enter');
  await expect(page.locator('.current-utterance')).toContainText("I'd rather leave that for later.");
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expect(meter).toHaveAttribute('value', '35');
  await expect(page.getByRole('group', { name: /full body view of Nora/ })).toHaveAccessibleDescription(/withdrawn/);
});

test('severe pain is visible in the exam close-up without leaving the body view', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  const body = page.getByRole('group', { name: /full body view of Nora/ });
  const closeup = page.locator('.exam-expression .patient-model-viewport');
  await expect(closeup).toHaveAttribute('aria-busy', 'false', { timeout: 20000 });
  await page.getByRole('button', { name: /palpate.*right wrist/i }).click();
  await expect(body).toHaveAccessibleDescription(/distressed/);
  await expect(closeup).toBeVisible();
  await expect(closeup).toHaveAccessibleDescription(/distressed/);
  await expect(body).toHaveAccessibleDescription(/neutral/);
  await expect(closeup).toBeHidden();
});

test('Talk loads a v2 skin with all five facial targets', async ({ page }) => {
  await page.goto('/?engine=local');
  const model = page.waitForRequest(request => new URL(request.url()).pathname === '/assets/adult-exam-v2.glb'
    && request.resourceType() === 'fetch');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  const response = await page.request.get((await model).url());
  expect(response.ok()).toBe(true);
  const bytes = await response.body();
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const skin = gltf.nodes.find((node: { name: string }) => node.name === 'Skin');
  expect(gltf.meshes[skin.mesh].extras.targetNames).toEqual(expect.arrayContaining([
    'blink_left', 'blink_right', 'guarded', 'open', 'distressed', 'wince', 'jawOpen',
  ]));
  await expect(page.getByRole('img', { name: /face view of Nora/ })).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.patient-model--face .patient-model-message')).toHaveCount(0);
});
