import { expect, test, type Page } from '@playwright/test';
import { PerspectiveCamera, Vector3 } from 'three';
import manifest from '../assets/manifest.json' with { type: 'json' };
import ankle from '../backend/landmarks/ankle-twist-v2.json' with { type: 'json' };
import wrist from '../backend/landmarks/wrist-fall-v2.json' with { type: 'json' };
import { choosePatient } from './helpers/entry';

const leftAnkle = ankle.regions.find(region => region.finding_id === 'left-lateral-ankle-press')!;

async function selectMeshPoint(page: Page, assetId: string, center: number[]) {
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.transcript-line.patient').first()).toBeVisible();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  const body = page.getByRole('group', { name: /full body view/ });
  await expect(body).toHaveAttribute('aria-busy', 'false');
  const canvas = body.locator('canvas');
  const { width, height } = (await canvas.boundingBox())!;
  const preset = manifest.assets.find(asset => asset.id === assetId && asset.version === 2)!.cameras.body;
  const camera = new PerspectiveCamera(preset.fov_degrees, width / height, .025, 20);
  camera.position.fromArray(preset.position);
  camera.lookAt(new Vector3().fromArray(preset.target));
  camera.updateMatrixWorld();
  const pixel = new Vector3().fromArray(center).project(camera);
  await canvas.click({ position: { x: width * (1 + pixel.x) / 2, y: height * (1 - pixel.y) / 2 } });
  await expect(page.getByRole('button', { name: 'Palpate here' })).toBeVisible();
}

test('regional ankle exams leave no pins and palpating the selected ankle adds one', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await choosePatient(page, 'Lena Ortiz · 24');
  await selectMeshPoint(page, ankle.asset.id, leftAnkle.center);

  const findings = page.getByRole('button', { name: /^View exam findings/ });
  const pins = page.getByRole('img', { name: /^Finding / });
  await page.getByRole('button', { name: 'Palpate the left ankle' }).click();
  await expect(findings).toContainText('1');
  await page.getByRole('button', { name: 'Palpate the right ankle' }).click();
  await expect(findings).toContainText('2');
  await expect(pins).toHaveCount(0);

  await page.getByRole('button', { name: 'Palpate here' }).click();
  await expect(findings).toContainText('3');
  await expect(pins).toHaveCount(1);
  await expect(pins).toHaveAccessibleName(/left ankle/);
});

test('extending the wrist at Nora’s right hand sends the mesh point and adds one pin', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  const site = wrist.regions.find(region => region.finding_id === 'right-wrist-extension')!;
  await selectMeshPoint(page, wrist.asset.id, site.center);

  const movement = page.getByRole('button', { name: 'Extend the wrist here' });
  await expect(movement).toBeVisible();
  const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/exams'));
  await movement.click();
  const exam = await response;
  expect(exam.ok()).toBe(true);
  expect(exam.request().postDataJSON()).toMatchObject({
    action: 'movement', maneuver: 'wrist_extension', node: site.node, asset: wrist.asset,
    point: [expect.any(Number), expect.any(Number), expect.any(Number)],
  });
  const pins = page.getByRole('img', { name: /^Finding / });
  await expect(pins).toHaveCount(1);
  await expect(pins).toHaveAccessibleName(/right wrist/);
});

test('the left ankle pin hides behind the right shin and reappears when rotated back', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&engine=local');
  await choosePatient(page, 'Lena Ortiz · 24');
  await selectMeshPoint(page, ankle.asset.id, leftAnkle.center);
  await page.getByRole('button', { name: 'Palpate here' }).click();
  const body = page.getByRole('group', { name: /full body view of Lena/ });
  const pin = body.getByRole('img', { name: 'Finding 1: left ankle', exact: true });
  await expect(pin).toBeVisible();

  // Thirteen keyboard steps turn the model a quarter turn from the front.
  for (let i = 0; i < 13; i++) await body.press('ArrowLeft');
  await expect(pin).toBeHidden();
  await expect(page.getByRole('button', { name: /^View exam findings/ })).toContainText('1');
  for (let i = 0; i < 13; i++) await body.press('ArrowRight');
  await expect(pin).toBeVisible();
});
