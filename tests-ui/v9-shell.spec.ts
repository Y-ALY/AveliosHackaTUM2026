import { expect, test, type Page } from '@playwright/test';
import { auditLayout } from './helpers/layoutAudit';

const SIZES = [13, 16, 20, 24, 36];
const LONG_LINE = 'Honestly I did not think it was anything at first, I just carried on with the morning shift at the bakery, '
  + 'lifting trays and wiping counters, but by lunchtime the whole thumb side of my wrist was throbbing and I could not '
  + 'grip the rolling pin properly, so my manager sent me home and here I am.';

async function expectClean(page: Page, where: string) {
  // Measure the settled layout: drawers and popovers slide in with short animations.
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))));
  const { sizes, overflow } = await auditLayout(page);
  expect(sizes, `${where}: sizes`).toContain(16);
  expect(sizes.filter(size => !SIZES.includes(size)), `${where}: off-scale sizes`).toEqual([]);
  expect(overflow, `${where}: overflow`).toEqual([]);
}

async function begin(page: Page) {
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
}

async function phase(page: Page, name: string) {
  const tab = page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'step');
}

for (const width of [1100, 1300, 1700]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('the entry handoff keeps the five sizes and its text inside its boxes', async ({ page }) => {
      await page.goto('/?engine=local');
      await expect(page.getByRole('heading', { name: 'Nora Weber' })).toBeVisible();
      await expectClean(page, 'Entry');
    });

    test('every phase keeps the five sizes and its text inside its boxes', async ({ page }) => {
      await begin(page);
      await expect(page.locator('.demo-banner, .engine-picker, .eyebrow, .app-footer, .step-number')).toHaveCount(0);
      await expectClean(page, 'Talk');

      await page.getByRole('button', { name: 'Notes', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Notes' })).toBeVisible();
      await expectClean(page, 'Talk with Notes open');
      await page.getByRole('button', { name: 'Close Notes' }).click();

      await phase(page, 'Examine');
      await page.getByRole('button', { name: 'Arms', exact: true }).click();
      await expect(page.getByRole('region', { name: 'arms examination' })).toBeVisible();
      await expectClean(page, 'Examine with popover');

      await phase(page, 'Plan');
      await expectClean(page, 'Plan');
      await page.getByRole('button', { name: 'Transcript', exact: true }).click();
      const transcript = page.getByRole('dialog', { name: 'Transcript' });
      await expect(transcript).toBeVisible();
      await expect.poll(() => page.locator('.plan-screen').evaluate(plan =>
        plan.getBoundingClientRect().right <= document.querySelector('.scene-drawer[open]')!.getBoundingClientRect().left + 1,
      )).toBe(true);
      await expectClean(page, 'Plan with Transcript open');

      await phase(page, 'Debrief');
      await page.getByText('View review', { exact: true }).click();
      await expect(page.getByRole('table', { name: 'Case, responses and notes' })).toBeVisible();
      await expectClean(page, 'Debrief');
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
    await page.goto('/?engine=local');
    await page.getByRole('button', { name: 'Begin consultation' }).click();
    await expect(page.locator('.scene-line')).toContainText('rolling pin');
    await expectClean(page, 'Talk with a long line');

    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await page.getByRole('textbox', { name: 'Clinical notes', exact: true }).fill(`${LONG_LINE}\n${LONG_LINE}`);
    await expectClean(page, 'Notes with long text');
    await page.getByRole('button', { name: 'Close Notes' }).click();

    await phase(page, 'Plan');
    await page.getByRole('textbox', { name: 'Free-text prescription' }).fill(LONG_LINE);
    await page.getByRole('textbox', { name: 'Working diagnosis & alternatives' }).fill(LONG_LINE);
    await expectClean(page, 'Plan with long text');

    await phase(page, 'Debrief');
    await expectClean(page, 'Debrief with a long diagnosis');
  });
});
