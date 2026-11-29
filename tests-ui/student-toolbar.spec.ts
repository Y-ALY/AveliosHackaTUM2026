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

test('the debrief keeps the consultation toolbar and its report actions accessible', async ({ page }) => {
  await page.goto('/student?engine=mock');
  await startConsultation(page);
  const header = page.locator('header.consultation-bar');
  const phases = header.getByRole('navigation', { name: 'Consultation phases' });
  const timer = header.getByRole('timer', { name: 'Elapsed time' });
  await phases.getByRole('button', { name: 'Prescribe' }).click();
  const widths = [1440, 320];
  const prescribeHeights: number[] = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    prescribeHeights.push((await header.boundingBox())!.height);
  }
  await page.setViewportSize({ width: widths[0], height: 800 });
  await finishConsultation(page);
  await expect(phases.getByRole('button', { name: 'Debrief' })).toHaveAttribute('aria-current', 'step');
  await expect(phases.getByRole('button', { name: 'Prescribe' })).toBeDisabled();
  await expect(header.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  for (const [index, width] of widths.entries()) {
    await page.setViewportSize({ width, height: 800 });
    await expect(header).toBeInViewport({ ratio: 1 });
    expect((await header.boundingBox())!.height).toBeCloseTo(prescribeHeights[index], 0);
    await expect(timer).toBeInViewport({ ratio: 1 });
    await expect(header.getByRole('link', { name: /Cue/ })).toBeInViewport({ ratio: 1 });
    for (const name of ['View my stats', 'Print or save as PDF', 'Export my session (JSON)', 'Open settings', /^Switch to/]) {
      await expect(header.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
    }
  }
  const download = page.waitForEvent('download');
  await header.getByRole('button', { name: 'Export my session (JSON)' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
  await page.emulateMedia({ media: 'print' });
  await expect(header).toBeHidden();
});
