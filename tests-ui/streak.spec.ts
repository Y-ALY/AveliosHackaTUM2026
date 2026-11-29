import { expect, test } from '@playwright/test';
import { finishConsultation } from './helpers/studentFlow';

test.use({ timezoneId: 'UTC' });

test('a completed day counts down to midnight and the next day offers to extend the same streak', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-28T23:59:57Z') });
  await page.clock.pauseAt(new Date('2026-11-28T23:59:58Z'));
  await page.addInitScript(() => {
    localStorage.setItem('avelios.stats.consultations', JSON.stringify([{
      patientName: 'Nora', caseTitle: 'Wrist', finishedAt: '2026-11-28T11:00:00Z', durationSec: 60, mode: 'text',
    }]));
  });
  await page.goto('/student?engine=mock');
  const badge = page.locator('.streak-badge');
  await expect(badge).toContainText('1-day streak');
  await expect(badge.getByRole('timer')).toHaveText('Practiced today. Next day in 0:00:02');
  await page.clock.fastForward(2000);
  await expect(badge).toContainText('1-day streak');
  await expect(badge.getByRole('timer')).toHaveText('24 h left to keep it');
  await page.getByRole('button', { name: 'View my stats' }).click();
  const streak = page.getByText('Current streak', { exact: true }).locator('..').locator('dd');
  await expect(streak).toHaveText('1 day');
  await page.clock.fastForward('24:00:00');
  await expect(streak).toHaveText('0 days');
});

test('only the student has a streak countdown, expiry warning and loss message', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-28T20:00:00Z') });
  await page.clock.pauseAt(new Date('2026-11-28T20:59:58Z'));
  await page.addInitScript(() => {
    localStorage.setItem('avelios.stats.consultations', JSON.stringify([{
      patientName: 'Nora Weber', caseTitle: 'Wrist pain', finishedAt: '2026-11-27T12:00:00Z', durationSec: 60, mode: 'text',
    }]));
  });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.goto('/teacher?engine=mock');
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  await expect(page.locator('.streak-badge')).toHaveCount(0);
  await page.goto('/student?engine=mock');

  await expect(page.locator('.streak-badge')).toHaveCount(1);
  const badge = page.locator('.entry-card .streak-badge');
  await expect(badge).toHaveAttribute('data-state', 'safe');
  await expect(badge.getByRole('timer')).toBeVisible();
  await expect(badge.getByRole('timer')).toHaveText('3 h 1 min left to keep it');
  const flame = badge.locator('.streak-badge__flame');
  const digits = badge.locator('.streak-badge__digits > span');
  await expect(flame).toHaveCSS('animation-name', 'streak-flicker');
  await expect(digits).toHaveCSS('animation-name', 'streak-roll');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(flame).toHaveCSS('animation-name', 'none');
  await expect(digits).toHaveCSS('animation-name', 'none');

  await page.clock.fastForward(4000);
  await expect(badge).toHaveAttribute('data-state', 'at-risk');
  await expect(badge.getByRole('timer')).toHaveText('3 h left to keep it');
  await expect(flame).toHaveCSS('color', 'rgb(180, 35, 24)');
  await page.clock.fastForward(3 * 60 * 60 * 1000);
  await expect(badge).toHaveAttribute('data-state', 'lost');
  await expect(badge).toContainText('Streak ended');
  await expect(badge.getByRole('timer')).toHaveCount(0);
});

test('finishing a teacher preview records no practice streak for either role', async ({ page }) => {
  await page.goto('/?engine=mock&patient=wrist-fall&teacherPreview=1');
  await expect(page).toHaveURL(/\/teacher\?engine=mock&patient=wrist-fall&teacherPreview=1$/);
  await expect(page.getByText('Teacher preview', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nora Weber, 29' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wrist pain after a fall' })).toBeVisible();
  await expect(page.locator('.streak-badge')).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('avelios.stats.teacher-activity'))).toBeNull();
  await page.goto('/student?engine=mock');
  await expect(page.locator('.entry-card .streak-badge')).toHaveText(/No active streak/);
});
