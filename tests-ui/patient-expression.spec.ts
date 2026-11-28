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
  expect(patientExpression([guarded, base])).toBe('guarded');
  expect(patientExpression([guarded, { ...base, trustAfter: 53 }])).toBe('open');
  expect(patientExpression([{ ...guarded, feedbackFlag: 'reluctance_after_blame' }])).toBe('distressed');
  expect(patientExpression([{ ...base, trustAfter: 50, feedbackFlag: 'possible_blame' }])).toBe('neutral');
  expect(patientExpression([guarded], 'concerned')).toBe('distressed');
  expect(patientExpression([guarded], 'wince')).toBe('wince');
  expect(patientExpression([guarded], 'neutral')).toBe('guarded');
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
  await question.fill('How does this affect your daily activities?');
  await question.press('Enter');
  await expect(page.locator('.transcript-line.patient').last()).toContainText('lifting trays');
  await question.fill("You're worried about lifting trays at work. Did I get that right?");
  await question.press('Enter');
  await expect(face).toHaveAccessibleDescription(/open/);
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
