import { expect, test, type Page } from '@playwright/test';
import { finishConsultation, startConsultation } from './helpers/studentFlow';
import { auditLayout } from './helpers/layoutAudit';

const SIZES = [13, 16, 20, 24, 36];
const LONG_LINE = 'Honestly I did not think it was anything at first, I just carried on with the morning shift at the bakery, '
  + 'lifting trays and wiping counters, but by lunchtime the whole thumb side of my wrist was throbbing and I could not '
  + 'grip the rolling pin properly, so my manager sent me home and here I am.';

async function expectClean(page: Page, where: string) {
  // Measure the settled layout: drawers and popovers slide in with short animations.
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))));
  const { sizes, overflow } = await auditLayout(page);
  expect(sizes, `${where}: sizes`).toContain(16);
  expect(sizes.filter(size => !SIZES.includes(size)), `${where}: off-scale sizes`).toEqual([]);
  expect(overflow, `${where}: overflow`).toEqual([]);
}

async function begin(page: Page) {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.locator('.scene-line')).toContainText('Hello.');
}

async function phase(page: Page, name: string) {
  const tab = page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'step');
}

for (const theme of ['light', 'dark'] as const) for (const width of [1100, 1300, 1700]) {
  test.describe(`${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 900 }, colorScheme: theme });

    test('the chooser and waiting room keep their text inside their boxes', async ({ page }) => {
      await page.goto('/?engine=local#choose');
      await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Student and teacher modes' })).toBeInViewport({ ratio: 1 });
      await page.getByRole('link', { name: 'Student mode', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
      await expectClean(page, 'Entry');
    });

    test('every phase keeps the five sizes and its text inside its boxes', async ({ page }) => {
      await begin(page);
      await expect(page.locator('.demo-banner, .engine-picker, .eyebrow, .app-footer, .step-number')).toHaveCount(0);
      await expectClean(page, 'Talk');

      await page.getByRole('button', { name: 'Open notes', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Notes' })).toBeVisible();
      await expectClean(page, 'Talk with Notes open');
      await page.getByRole('button', { name: 'Close notes' }).click();

      await phase(page, 'Examine');
      await page.getByRole('button', { name: 'Arms', exact: true }).click();
      await expect(page.getByRole('region', { name: 'arms examination' })).toBeVisible();
      await expectClean(page, 'Examine with popover');

      await phase(page, 'Prescribe');
      const chart = page.getByRole('region', { name: 'Patient chart' });
      const portrait = page.locator('.prescribe-patient');
      await expect(chart).toBeVisible();
      await expect(portrait.locator('canvas')).toBeVisible();
      expect((await chart.boundingBox())!.width).toBeCloseTo(width * .46, 0);
      expect((await portrait.boundingBox())!.x).toBeLessThan((await chart.boundingBox())!.x);
      await expect(page.getByRole('button', { name: 'Finish consultation' })).toBeInViewport({ ratio: 1 });
      for (const tab of ['Chart entries', 'E-prescription', 'Follow-up']) {
        await chart.getByRole('tab', { name: tab }).click();
        await expectClean(page, `Prescribe · ${tab}`);
      }
      await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
      const transcript = page.getByRole('dialog', { name: 'Transcript' });
      await expect(transcript).toBeVisible();
      await expect.poll(async () => (await chart.boundingBox())!.x + (await chart.boundingBox())!.width
        <= (await transcript.boundingBox())!.x + 1).toBe(true);
      await expectClean(page, 'Prescribe with Transcript open');
      await page.getByRole('button', { name: 'Close transcript' }).click();
      await finishConsultation(page);
      await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible();
      await expectClean(page, 'Report card');
      await page.getByText('View transcript', { exact: true }).click();
      await expectClean(page, 'Report card with review open');
      await page.getByRole('button', { name: 'View my stats' }).click();
      await expect(page.getByRole('region', { name: 'Consultations' })).toContainText('Nora Weber');
      await expectClean(page, 'Stats');
      const activity = page.getByRole('region', { name: 'Practice activity' });
      await expect(activity.getByRole('img')).toBeVisible();
      await expect(activity.getByRole('table')).toHaveCount(0);
      await page.goto('/?role=teacher');
      await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
      await expectClean(page, 'Teacher dashboard');
      await page.getByRole('button', { name: 'Patient case builder' }).click();
      await expect(page.getByLabel('Patient name')).toBeVisible();
      await expectClean(page, 'Teacher case builder');
    });
  });
}

test.describe('long copy', () => {
  test.use({ viewport: { width: 1100, height: 900 } });

  test('a long patient line, note and prescription stay inside their boxes', async ({ page }) => {
    // Lengthen the case service's own opening line so the dialogue box gets real long copy.
    await page.route('**/api/v1/sessions', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      const session = await response.json();
      await route.fulfill({ response, json: { ...session, opening: { ...session.opening, text: LONG_LINE } } });
    });
    await page.goto('/?role=student&engine=local');
    await startConsultation(page);
    await expect(page.locator('.scene-line')).toContainText('rolling pin');
    await expectClean(page, 'Talk with a long line');

    await page.getByRole('button', { name: 'Open notes', exact: true }).click();
    await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill(`${LONG_LINE}\n${LONG_LINE}`);
    await expectClean(page, 'Notes with long text');
    await page.getByRole('button', { name: 'Close notes' }).click();

    await phase(page, 'Prescribe');
    await page.getByRole('tab', { name: 'E-prescription' }).click();
    await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(LONG_LINE);
    await expectClean(page, 'Prescribe with a long prescription');
    await page.getByRole('tab', { name: 'Chart entries' }).click();
    await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill(LONG_LINE);
    await expectClean(page, 'Plan with long text');

    await finishConsultation(page);
    await expectClean(page, 'Report card after a long diagnosis');
  });
});
