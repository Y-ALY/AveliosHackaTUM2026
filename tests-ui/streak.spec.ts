import { expect, test } from '@playwright/test';

test('both roles show a countdown, switch to red near expiry and report a lost streak', async ({ page }) => {
  const start = new Date(2026, 10, 28, 20, 59, 57);
  const activity = new Date(2026, 10, 27, 12);
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.addInitScript(date => {
    localStorage.setItem('avelios.stats.consultations', JSON.stringify([{
      patientName: 'Nora Weber', caseTitle: 'Wrist pain', finishedAt: date, durationSec: 60, mode: 'text',
    }]));
    const day = new Date(date);
    localStorage.setItem('avelios.stats.teacher-activity', JSON.stringify([
      Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / 86_400_000,
    ]));
  }, activity.toISOString());
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.goto('/?engine=mock');

  const badges = page.locator('.entrance-role .streak-badge');
  await expect(badges).toHaveCount(2);
  for (const badge of await badges.all()) {
    await expect(badge).toHaveAttribute('data-state', 'safe');
    await expect(badge.getByRole('timer')).toBeVisible();
    await expect(badge.locator('.streak-badge__flame')).toHaveCSS('animation-name', 'streak-flicker');
    await expect(badge.locator('.streak-badge__digits > span')).toHaveCSS('animation-name', 'streak-roll');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const element of await badges.locator('.streak-badge__flame, .streak-badge__digits > span').all()) {
    await expect(element).toHaveCSS('animation-name', 'none');
  }

  await page.clock.fastForward(4000);
  for (const badge of await badges.all()) {
    await expect(badge).toHaveAttribute('data-state', 'at-risk');
    await expect(badge.locator('.streak-badge__flame')).toHaveCSS('color', 'rgb(180, 35, 24)');
  }
  await page.clock.fastForward(3 * 60 * 60 * 1000);
  for (const badge of await badges.all()) {
    await expect(badge).toHaveAttribute('data-state', 'lost');
    await expect(badge).toContainText('Streak ended');
    await expect(badge.getByRole('timer')).toHaveCount(0);
  }
});
