import { test, expect, type Locator, type Page } from '@playwright/test';
import { MathUtils, PerspectiveCamera, Spherical, Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import type { PatientAsset } from '../src/patientAssets';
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

const latest = (id: string) => manifest.assets.find(asset => asset.id === id && asset.version === 2)!;
type CaseAsset = ReturnType<typeof latest>;
const bodyView = (page: Page) => page.locator('.exam-model-panel .patient-model-viewport');
const visibleReply = (page: Page) => page.locator('.transcript-line.patient:visible').last();

async function question(page: Page, text: string, phrase: string | RegExp) {
  const field = page.getByRole('textbox', { name: 'Your question to the patient' });
  const count = await page.locator('.transcript-line.patient:visible').count();
  await field.fill(text);
  await field.press('Enter');
  await expect(page.locator('.transcript-line.patient:visible')).toHaveCount(count + 1);
  await expect(visibleReply(page)).toContainText(phrase, { ignoreCase: true });
}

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
    const asset = latest(item.asset);
    const regions = 'regions' in asset ? asset.regions! : [];
    const landmark = JSON.parse(readFileSync(`backend/landmarks/${item.id}-v2.json`, 'utf8')).regions[0];
    const bodyAsset = page.waitForResponse(response => new URL(response.url()).pathname === asset.url && response.ok() && !new URL(response.url()).search);
    await page.goto('/?engine=local');
    await page.getByLabel('Choose a patient').selectOption(item.id);
    await bodyAsset;
    await expect(page.getByRole('img', { name: /3D face view/ })).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: /Start interview/ }).click();
    await expect(visibleReply(page)).toBeVisible();
    for (const [text, reply] of item.questions) await question(page, text, reply);

    await page.getByRole('button', { name: 'View full body' }).click();
    const viewer = bodyView(page);
    await expect(viewer).toHaveAttribute('aria-busy', 'false');
    const box = (await viewer.boundingBox())!;
    const sideRegion = `${item.side}-${item.region}`;
    const anchor = regions.find(region => region.id === sideRegion)!;
    await viewer.click({ position: pixels(asset, box, anchor.point) });
    await expect(page.getByText(`Selected spot: ${item.side} ${item.region}`)).toBeVisible();
    await expect(page.locator('.findings-list article')).toHaveCount(0);
    await question(page, 'Does it hurt there?', 'until you examine');

    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('palpation');
    await viewer.click({ position: { x: 10, y: 10 } });
    await rotate(viewer, item.steps);
    await expect(page.locator('.findings-list article')).toHaveCount(0);
    await viewer.click({ position: pixels(asset, box, landmark.center, item.steps) });
    const findings = page.locator('.findings-list article');
    await expect(findings).toHaveCount(1);
    const firstText = await findings.first().locator('p').innerText();
    expect(firstText).toMatch(/Ow|stings|sore/);
    await expect(findings.first()).toContainText(`${item.side} ${item.region}`);

    await rotate(viewer, -item.steps);
    const otherSide = item.side === 'right' ? 'left' : 'right';
    const neutral = regions.find(region => region.id === `${otherSide}-${item.region}`)!;
    await viewer.click({ position: pixels(asset, box, neutral.point) });
    await expect(findings).toHaveCount(2);
    await expect(findings.last()).toContainText(`${otherSide} ${item.region}`);
    await expect(findings.last()).toContainText(/doesn't hurt|fine/);

    await findings.first().getByRole('button', { name: 'Ask about this exam' }).click();
    await page.getByRole('button', { name: 'Back to interview' }).click();
    const scores: Record<number, string> = { 7: 'seven', 6: 'six', 3: 'three' };
    await question(page, 'How much did that hurt?', scores[item.pain]);
    await page.getByRole('button', { name: 'View full body' }).click();
    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption(item.move);
    await page.getByLabel('Body region').selectOption(sideRegion);
    await page.getByRole('button', { name: 'Perform action' }).click();
    await expect(findings).toHaveCount(3);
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
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: /Start interview/ }).click();
  await expect(visibleReply(page)).toBeVisible();
  await page.getByRole('button', { name: 'View full body' }).click();
  const viewer = bodyView(page);
  await expect(viewer).toHaveAttribute('aria-busy', 'false');
  await viewer.scrollIntoViewIfNeeded();
  const box = (await viewer.boundingBox())!;
  const torso = latest('adult-exam').regions!.find(region => region.id === 'torso')!;
  const position = pixels(latest('adult-exam'), box, torso.point);
  const x = box.x + position.x;
  const y = box.y + position.y;
  await page.touchscreen.tap(x, y);
  await expect(page.getByText('Selected spot: torso')).toBeVisible();
  await expect(page.locator('.findings-list article')).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('palpation');
  await viewer.scrollIntoViewIfNeeded();
  const body = (await viewer.boundingBox())!;
  const cx = body.x + body.width / 2;
  const cy = body.y + body.height * .4;
  let posts = 0;
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/exams')) posts++; });
  const touch = await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 20, y: cy, id: 0 }, { x: cx + 20, y: cy, id: 1 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 40, y: cy, id: 0 }, { x: cx + 40, y: cy, id: 1 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 0 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 60, y: cy + 5, id: 0 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await viewer.press('+');
  await expect(page.locator('.findings-list article')).toHaveCount(0);
  expect(posts).toBe(0);
  await context.close();
});
