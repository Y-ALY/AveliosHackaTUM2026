import { test, expect, type Locator, type Page } from '@playwright/test';
import { MathUtils, PerspectiveCamera, Spherical, Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import type { PatientAsset } from '../src/patientAssets';
import { startConsultation } from './helpers/studentFlow';

const manifest = JSON.parse(readFileSync('assets/manifest.json', 'utf8')) as { assets: PatientAsset[] };
const asset = manifest.assets.find(entry => entry.id === 'adult-exam' && entry.version === 2)!;
// Nora's tender spot (the right anatomical snuffbox) and the camera turn that shows it.
const snuffbox = JSON.parse(readFileSync('backend/landmarks/wrist-fall-v2.json', 'utf8')).regions[0].center as number[];
const STEPS = -22;

const bodyView = (page: Page) => page.locator('.exam-model-panel .patient-model-viewport');
const reply = (page: Page) => page.locator('.exam-reply:visible').last();

function pixels(box: { width: number; height: number }, point: number[], steps: number) {
  const preset = asset.cameras.body;
  const aspect = box.width / box.height;
  const fit = Math.max(1, .45 / aspect);
  const fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(preset.fov_degrees / 2)) * fit));
  const camera = new PerspectiveCamera(fov, aspect, .025, 20);
  const target = new Vector3().fromArray(preset.target);
  const offset = new Vector3().fromArray(preset.position).sub(target);
  const orbit = new Spherical().setFromVector3(offset);
  orbit.theta += steps * .12;
  camera.position.copy(target).add(offset.setFromSpherical(orbit));
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const projected = new Vector3().fromArray(point).project(camera);
  return { x: (1 + projected.x) * box.width / 2, y: (1 - projected.y) * box.height / 2 };
}

async function openExam(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name: 'Examine', exact: true }).click();
  const viewer = bodyView(page);
  await expect(viewer).toHaveAttribute('aria-busy', 'false');
  await viewer.focus();
  for (let index = 0; index < Math.abs(STEPS); index++) await viewer.press(STEPS > 0 ? 'ArrowRight' : 'ArrowLeft');
  const box = (await viewer.boundingBox())!;
  const spot = pixels(box, snuffbox, STEPS);
  return { viewer, x: box.x + spot.x, y: box.y + spot.y };
}

async function record(page: Page) {
  await page.getByRole('button', { name: /^View exam findings/ }).click();
  const log = page.getByRole('log', { name: 'Exam record' });
  const headings = await log.getByRole('heading').allTextContents();
  await page.getByRole('button', { name: 'Close exam findings' }).click();
  return headings;
}

test('a firm press that eases off after the pain gets the authored reaction and no deduction', async ({ page }) => {
  const { x, y } = await openExam(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  const gauge = page.locator('.exam-model-panel .patient-press-gauge');
  await expect(gauge).toBeVisible();
  await expect(reply(page)).toHaveText('“Ow, right there.”');
  await page.mouse.up();
  await expect(gauge).toBeHidden();
  // Released in time: the patient does not pull away.
  await page.waitForTimeout(2600);
  await expect(reply(page)).toHaveText('“Ow, right there.”');
  expect(await record(page)).toEqual(['right wrist · palpation']);
});

test('pressing on after the pain makes the patient pull away and is recorded', async ({ page }) => {
  const { x, y } = await openExam(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(reply(page)).toHaveText('“Ow, right there.”');
  // Holding on: the press deepens and the patient snatches the wrist away, which ends the press.
  await expect(reply(page)).toHaveText('“Ow! Okay, okay, you can stop pressing now.”', { timeout: 6000 });
  await expect(page.locator('.exam-model-panel .patient-press-gauge')).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'The patient pulled away' })).toBeAttached();
  await page.mouse.up();
  expect(await record(page)).toEqual(['right wrist · palpation', 'right wrist · palpation · pressed on after pain']);
});

test('a short light touch on the tender spot makes the patient wary without the finding', async ({ page }) => {
  const { x, y } = await openExam(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.locator('.exam-model-panel .patient-press-gauge')).toBeVisible();
  await page.mouse.up();
  await expect(reply(page)).toHaveText('“Mm. Careful there.”');
  expect(await record(page)).toEqual(['right wrist · palpation · light touch']);
});

test('a click still selects the spot, and the buttons offer a light touch and a firm palpation', async ({ page }) => {
  const { viewer, x, y } = await openExam(page);
  const box = (await viewer.boundingBox())!;
  await viewer.click({ position: { x: x - box.x, y: y - box.y } });
  const actions = page.getByRole('group', { name: 'Right wrist exam actions' });
  await expect(page.locator('.exam-model-panel .patient-press-gauge')).toBeHidden();
  await actions.getByRole('button', { name: 'Light touch here' }).click();
  await expect(reply(page)).toHaveText('“Mm. Careful there.”');
  await expect(actions.getByRole('button', { name: 'Palpate here' })).toBeEnabled();
  await actions.getByRole('button', { name: 'Palpate here' }).click();
  await expect(reply(page)).toHaveText('“Ow, right there.”');
});

test('dragging still turns the patient instead of pressing', async ({ page }) => {
  const { x, y } = await openExam(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(page.locator('.exam-model-panel .patient-press-gauge')).toBeHidden();
  expect(await record(page)).toEqual([]);
});

test('a pen presses only as hard as it is pressed, and easing off after the pain is not pressing on', async ({ page }) => {
  const { x, y } = await openExam(page);
  const cdp = await page.context().newCDPSession(page);
  const pen = (type: string, force: number) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force } as never);
  const gauge = page.locator('.exam-model-panel .patient-press-gauge');
  await pen('mouseMoved', 0);
  await pen('mousePressed', .25);
  await expect(gauge).toBeVisible();
  // Held lightly well past the time that holding still would take to reach firm pressure.
  await page.waitForTimeout(2500);
  await expect(gauge).toContainText('Light');
  await pen('mouseMoved', .6);
  await expect(reply(page)).toHaveText('“Ow, right there.”');
  await expect(gauge).toContainText('Firm');
  // Easing off at once: the patient does not pull away.
  await pen('mouseMoved', .2);
  await page.waitForTimeout(2500);
  await pen('mouseReleased', 0);
  await expect(reply(page)).toHaveText('“Ow, right there.”');
  expect(await record(page)).toEqual(['right wrist · palpation']);
});
