import { expect, test } from '@playwright/test';
import { finishConsultation, startConsultation } from './helpers/studentFlow';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

test('the student theme button collapses at rest and expands on hover and keyboard focus', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/student?engine=mock');
  const toggle = page.getByRole('button', { name: 'Switch to dark mode' });
  const width = () => toggle.evaluate(button => button.getBoundingClientRect().width);
  await expect.poll(width).toBeGreaterThan(90);
  await expect.poll(width).toBeLessThanOrEqual(48);
  await toggle.hover();
  await expect.poll(width).toBeGreaterThan(90);
  await page.mouse.move(0, 0);
  await expect.poll(width).toBeLessThanOrEqual(48);
  await page.getByRole('button', { name: 'Open settings' }).focus();
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  await expect.poll(width).toBeGreaterThan(90);
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 720 } });

  test('one tap switches the theme and briefly reveals its label', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('/student?engine=mock');
    const toggle = page.getByRole('button', { name: /^Switch to (dark|light) mode$/ });
    const label = toggle.locator('.theme-toggle-label');
    await expect(label).toBeVisible();
    await expect(label).toBeHidden();
    await toggle.tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(label).toHaveText('Switch to light mode');
    await expect(label).toBeInViewport({ ratio: 1 });
    await expect(label).toBeHidden();
  });
});

test('the debrief separates the report actions and keeps them usable on a phone', async ({ page }) => {
  await page.goto('/student?engine=mock');
  await startConsultation(page);
  const header = page.locator('header.consultation-bar');
  const phases = header.getByRole('navigation', { name: 'Consultation phases' });
  const timer = header.getByRole('timer', { name: 'Elapsed time' });
  await phases.getByRole('button', { name: 'Prescribe' }).click();
  await finishConsultation(page);
  await expect(phases.getByRole('button', { name: 'Debrief' })).toHaveAttribute('aria-current', 'step');
  await expect(phases.getByRole('button', { name: 'Prescribe' })).toBeDisabled();
  const stats = header.getByRole('button', { name: 'View my stats' });
  const pdf = header.getByRole('button', { name: 'Print or save as PDF' });
  const exportButton = header.getByRole('button', { name: 'Export my session (JSON)' });
  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(header).toBeInViewport({ ratio: 1 });
    await expect(timer).toBeInViewport({ ratio: 1 });
    await expect(header.getByRole('link', { name: /Cue/ })).toBeInViewport({ ratio: 1 });
    for (const button of [stats, pdf, exportButton]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(button.locator('.scene-tool-label')).toBeVisible();
    }
    await expect(header.getByRole('button', { name: 'Open settings' })).toBeInViewport({ ratio: 1 });
    await expect(header.getByRole('button', { name: /^Switch to/ })).toBeInViewport({ ratio: 1 });
    const actions = (await stats.boundingBox())!;
    const elapsed = (await timer.boundingBox())!;
    const current = phases.getByRole('button', { name: 'Debrief' });
    await expect(current.getByText('Debrief')).toBeVisible();
    const step = (await current.boundingBox())!;
    expect(elapsed.y).toBeLessThan(step.y + step.height);
    if (width === 1440) {
      expect(actions.x).toBeGreaterThan(width / 2);
      expect(actions.y).toBeLessThan(elapsed.y + elapsed.height);
    } else {
      expect(actions.y).toBeGreaterThan(elapsed.y + elapsed.height);
    }
  }
  const download = page.waitForEvent('download');
  await exportButton.click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
  const print = page.evaluate(() => new Promise<void>(resolve => { window.print = resolve; }));
  await pdf.click();
  await print;
  await page.emulateMedia({ media: 'print' });
  await expect(header).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await stats.click();
  await expect(page).toHaveURL(/\/student\/statistics/);
});
