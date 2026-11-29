import { test, expect, type Locator, type Page } from '@playwright/test';
import { MathUtils, PerspectiveCamera, Spherical, Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import type { PatientAsset } from '../src/patientAssets';
import { finishConsultation } from './helpers/studentFlow';
const manifest = JSON.parse(readFileSync('assets/manifest.json', 'utf8')) as { assets: PatientAsset[] };

const cases = [
  { id: 'wrist-fall', asset: 'adult-exam', name: 'Nora', side: 'right', region: 'wrist', pain: 7, move: 'wrist_extension', steps: -22,
    questions: [['What were you doing just before you put your hand out?', 'wet steps'],
      ['Tell me about work and allergies.', 'bakery'], ['You fell from a ladder, right?', 'wet steps']] },
  { id: 'ankle-twist', asset: 'lena-exam', name: 'Lena', side: 'left', region: 'ankle', pain: 6, move: 'ankle_inversion', steps: 10,
    questions: [['Can you put weight on it?', 'limping'], ['When did it happen, and do you have any allergies?', 'last night'],
      ['What are you worried about?', 'rather leave']] },
  { id: 'shoulder-overhead', asset: 'sam-exam', name: 'Sam', side: 'right', region: 'shoulder', pain: 3, move: 'overhead_raise', steps: -10,
    questions: [['How long has it bothered you?', 'six weeks'], ['Does it spread, and what makes it worse?', 'shoulder'],
      ['Did you tear it lifting a 100-pound box?', "don't know"]] },
] as const;

const latest_ = (id: string) => manifest.assets.find(asset => asset.id === id && asset.version === 2)!;
type CaseAsset = ReturnType<typeof latest_>;
const bodyView = (page: Page) => page.locator('.exam-model-panel .patient-model-viewport');
// The scene shows the patient's latest line: the Talk dialogue box, or the reaction in Examine.
const latest = (page: Page) => page.locator('.scene-line .current-utterance:visible, .exam-reply:visible').last();
const findingsButton = (page: Page) => page.getByRole('button', { name: /^View exam findings/ });
const movements = { wrist_extension: 'Extend the wrist here', ankle_inversion: 'Invert the ankle here', overhead_raise: 'Raise the arm overhead here' };
const areas = { wrist: 'Arms', shoulder: 'Arms', ankle: 'Legs' };

async function question(page: Page, text: string, phrase: string | RegExp) {
  const field = page.getByRole('textbox', { name: /^(Your question to|What you say to) the patient$/ });
  await expect(field).toBeEnabled();
  await field.fill(text);
  await expect(page.getByRole('button', { name: /^Send (question|message)$/ })).toBeEnabled();
  await field.press('Enter');
  await expect(latest(page)).toContainText(phrase, { ignoreCase: true });
}

test('a student can ask Nora before palpating her wrist in Examine', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.getByRole('textbox', { name: 'Your question to the patient', exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Bedside communication' })).toBeVisible();

  await page.getByRole('textbox', { name: 'What you say to the patient', exact: true }).fill('Is it okay if I press on your wrist?');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(latest(page)).toContainText("Yes, that's fine.", { timeout: 15000 });
  await expect(findingsButton(page)).toContainText('0');
  const palpation = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/exams'));
  await page.getByRole('button', { name: 'Palpate the right wrist', exact: true }).click();
  expect(await (await palpation).json()).toMatchObject({ sequence: 2, option_id: 'palpate-right-wrist' });
  await expect(findingsButton(page)).toContainText('1', { timeout: 15000 });
});

test('teacher review keeps bedside actions, patient replies and the separate differential reasoning entry', async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await page.getByRole('button', { name: 'Arms', exact: true }).click();
  await page.getByRole('combobox', { name: 'Spot', exact: true }).selectOption('right-wrist');
  const bedside = page.getByRole('group', { name: 'Bedside communication' });
  for (const [action, reply] of [
    ['Ask permission to examine', "Yes, that's fine."],
    ['Explain the exam step', 'Okay, go ahead.'],
  ]) {
    await bedside.getByRole('button', { name: action }).click();
    await expect(latest(page)).toContainText(reply, { timeout: 15000 });
  }
  await expect(findingsButton(page)).toContainText('0');
  await page.getByRole('button', { name: 'Ask the patient to extend the right wrist' }).click();
  await expect(findingsButton(page)).toContainText('1', { timeout: 15000 });
  await bedside.getByRole('button', { name: 'Ask if movement reproduces pain' }).click();
  await expect(latest(page)).toContainText('That one hurt.', { timeout: 15000 });

  const diagnosis = 'Possible scaphoid fracture.';
  const reasoning = 'Focal wrist tenderness makes a simple sprain less likely.';
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByLabel('Working diagnosis & alternatives').fill(diagnosis);
  await page.getByLabel('Differential & reasoning', { exact: true }).fill(reasoning);
  await finishConsultation(page);
  const student = `Bedside ${Date.now()}`;
  await page.getByLabel('Student name or demo ID').fill(student);
  const submission = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/submission'));
  await page.getByRole('button', { name: 'Submit for teacher review' }).click();
  expect((await submission).postDataJSON()).toMatchObject({ diagnosis, clinical_reasoning: reasoning, plan: expect.stringContaining(reasoning) });
  await expect(page.getByText('Consultation submitted for teacher review.')).toBeVisible();
  await page.goto('/?role=teacher&engine=local');
  await page.getByRole('button', { name: `Open review of ${student}, Nora Weber` }).click();
  const transcript = page.getByRole('region', { name: '1. Transcript' });
  await expect(transcript.locator('.review-exchange')).toHaveText([
    /May I examine your right wrist\?.*Yes, that's fine\./s,
    /I'll look at your right wrist first to check for swelling\..*Okay, go ahead\./s,
    /Did that movement bring on your usual pain\?.*That one hurt\./s,
  ]);
  await expect(transcript.locator('.review-exam')).toHaveCount(1);
});

function pixels(asset: CaseAsset, box: { width: number; height: number }, point: number[], steps = 0) {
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

async function rotate(viewer: Locator, steps: number) {
  await viewer.focus();
  for (let index = 0; index < Math.abs(steps); index++) await viewer.press(steps > 0 ? 'ArrowRight' : 'ArrowLeft');
}

for (const item of cases) {
  test(`${item.name} selects, asks, palpates both sides, moves, and revisits the first exam`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const asset = latest_(item.asset);
    const regions = 'regions' in asset ? asset.regions! : [];
    const landmark = JSON.parse(readFileSync(`backend/landmarks/${item.id}-v2.json`, 'utf8')).regions[0];
    await page.goto(`/?role=student&engine=local&patient=${item.id}`);
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    await expect(latest(page)).toBeVisible();
    for (const [text, reply] of item.questions) await question(page, text, reply);

    await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name: 'Examine', exact: true }).click();
    const viewer = bodyView(page);
    await expect(viewer).toHaveAttribute('aria-busy', 'false');
    const contact = async (point: number[], steps = 0) =>
      viewer.click({ position: pixels(asset, (await viewer.boundingBox())!, point, steps) });
    const title = (side: string) => `${side[0].toUpperCase()}${side.slice(1)} ${item.region}`;
    const sideRegion = `${item.side}-${item.region}`;
    const anchor = regions.find(region => region.id === sideRegion)!;
    await contact(anchor.point);
    await expect(page.getByRole('heading', { name: title(item.side), exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Ask about this spot' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Next question refers to: ${title(item.side)}` })).toBeVisible();
    await expect(findingsButton(page)).toContainText('0');
    await question(page, 'Does it hurt there?', 'Yes, it hurts there.');

    // A click that misses the body and the orbit keys record nothing.
    await viewer.click({ position: { x: 10, y: 10 } });
    await rotate(viewer, item.steps);
    await expect(findingsButton(page)).toContainText('0');
    await contact(landmark.center, item.steps);
    await page.getByRole('button', { name: 'Palpate here' }).click();
    await expect(findingsButton(page)).toContainText('1');
    await expect(latest(page)).toHaveText(/Ow|stings|sore/);

    await rotate(viewer, -item.steps);
    const otherSide = item.side === 'right' ? 'left' : 'right';
    const neutral = regions.find(region => region.id === `${otherSide}-${item.region}`)!;
    await contact(neutral.point);
    await expect(page.getByRole('heading', { name: title(otherSide), exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Palpate here' }).click();
    await expect(findingsButton(page)).toContainText('2');
    await expect(latest(page)).toHaveText(/doesn't hurt|fine/);

    await findingsButton(page).click();
    const findings = page.locator('.findings-list article');
    await expect(findings).toHaveCount(2);
    await expect(findings.first()).toContainText(`${item.side} ${item.region}`);
    await expect(findings.last()).toContainText(`${otherSide} ${item.region}`);
    await findings.first().getByRole('button', { name: 'Ask about this exam' }).click();
    await page.getByRole('button', { name: 'Close exam findings' }).click();
    const scores: Record<number, string> = { 7: 'seven', 6: 'six', 3: 'three' };
    await question(page, 'How much did that hurt?', scores[item.pain]);

    // The keyboard path: choose the area and a calibrated spot, then the movement for that joint.
    await page.getByRole('group', { name: 'Body areas' }).getByRole('button', { name: areas[item.region] }).click();
    await page.getByLabel('Spot').selectOption(sideRegion);
    await page.getByRole('button', { name: movements[item.move] }).click();
    await expect(findingsButton(page)).toContainText('3');
    await findingsButton(page).click();
    await expect(findings.last()).toContainText(item.move.replaceAll('_', ' '));
    const historyId = await page.evaluate(async () => {
      const starts = performance.getEntriesByType('resource').map(entry => entry.name);
      return starts.findLast(name => /\/case-api\/api\/v1\/sessions\/[a-f\d-]+$/.test(name));
    });
    expect(historyId).toBeTruthy();
    const debrief = await (await page.request.get(historyId + '/debrief')).json();
    expect(debrief.history.filter((event: { kind: string }) => event.kind === 'exam')).toHaveLength(3);
  });
}

test('narrow touch selection works and a pinch, drag and zoom write no examination events', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(latest(page)).toBeVisible();
  await page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name: 'Examine', exact: true }).click();
  const viewer = bodyView(page);
  await expect(viewer).toHaveAttribute('aria-busy', 'false');
  await viewer.scrollIntoViewIfNeeded();
  const box = (await viewer.boundingBox())!;
  const torso = latest_('adult-exam').regions!.find(region => region.id === 'torso')!;
  const position = pixels(latest_('adult-exam'), box, torso.point);
  await page.touchscreen.tap(box.x + position.x, box.y + position.y);
  await expect(page.getByRole('heading', { name: 'Torso', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close exam actions' }).click();

  await viewer.scrollIntoViewIfNeeded();
  const body = (await viewer.boundingBox())!;
  const cx = body.x + body.width / 2;
  const cy = body.y + body.height * .4;
  let posts = 0;
  page.on('request', req => { if (req.method() === 'POST' && (req.url().endsWith('/exams') || req.url().endsWith('/selections'))) posts++; });
  const touch = await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 20, y: cy, id: 0 }, { x: cx + 20, y: cy, id: 1 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 40, y: cy, id: 0 }, { x: cx + 40, y: cy, id: 1 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 0 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 60, y: cy + 5, id: 0 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await viewer.press('+');
  // A pinch or drag opens no exam actions and writes nothing.
  await expect(page.locator('.exam-popover')).toHaveCount(0);
  await expect(findingsButton(page)).toContainText('0');
  expect(posts).toBe(0);
  await context.close();
});
