import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';

for (const theme of ['light', 'dark'] as const) {
  test(`student finishes a consultation and returns to entry in ${theme} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    const capture = async (view: string) => {
      if (process.env.AVELIOS_SCREENSHOTS) {
        await page.screenshot({ path: `${process.env.AVELIOS_SCREENSHOTS}/${theme}-${view}.png`, fullPage: true });
      }
    };
    const reactWarnings: string[] = [];
    page.on('console', message => {
      if (/same key|unique "key" prop/.test(message.text())) reactWarnings.push(message.text());
    });
    await page.goto('/?engine=local&patient=wrist-fall#choose');
    await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
    await capture('entrance');
    await page.getByRole('link', { name: 'Student mode', exact: true }).click();
    await expect(page).toHaveURL(/\/student\?engine=local&patient=wrist-fall$/);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await capture('handoff');
    await startConsultation(page);
    const phases = page.getByRole('navigation', { name: 'Consultation phases' });
    await expect(phases.getByRole('button')).toHaveText(['Talk', 'Examine', 'Prescribe', 'Debrief']);
    await expect(phases.getByRole('button', { name: 'Debrief' })).toBeDisabled();
    await expect(page.locator('.scene-line')).toContainText('Hello.');
    await expect(page.getByRole('img', { name: /3D face view/ })).toHaveAttribute('aria-busy', 'false');
    await capture('talk');
    await page.getByRole('button', { name: 'Open notes', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Notes' })).toBeVisible();
    await page.getByRole('button', { name: 'Close notes' }).click();
    await phases.getByRole('button', { name: 'Examine' }).click();
    const model = page.getByRole('group', { name: /full body view/ });
    await expect(model).toHaveAttribute('aria-busy', 'false');
    await expect(model.locator('canvas')).toBeVisible();
    await expect(page.locator('.exam-model-panel .patient-model-message')).toHaveCount(0);
    const box = (await model.boundingBox())!;
    await model.click({ position: { x: box.width / 2, y: box.height * .4 } });
    await page.getByRole('button', { name: 'Palpate here' }).click();
    await expect(page.getByRole('img', { name: /^Finding 1:/ })).toBeVisible();
    await page.getByRole('button', { name: 'Arms', exact: true }).click();
    await expect(page.getByRole('region', { name: 'arms examination' })).toBeVisible();
    await capture('examine');
    await phases.getByRole('button', { name: 'Prescribe' }).click();
    await expect(page.getByRole('region', { name: 'Patient chart' })).toBeVisible();
    await expect(page.locator('.prescribe-patient [aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await capture('prescribe');
    await page.getByRole('tab', { name: 'E-prescription' }).click();
    const prescription = page.getByRole('textbox', { name: 'Free-text prescription' });
    await prescription.fill('Discuss analgesia with supervisor.');
    await page.getByRole('button', { name: 'View case handoff' }).click();
    await expect(page.getByText('Unfinished consultation')).toBeVisible();
    await page.getByRole('button', { name: 'Continue consultation with Nora Weber' }).click();
    await expect(phases.getByRole('button', { name: 'Prescribe' })).toHaveAttribute('aria-current', 'step');
    await expect(prescription).toHaveValue('Discuss analgesia with supervisor.');
    const finish = page.getByRole('button', { name: 'Finish consultation', exact: true });
    await finish.click();
    const dialog = page.getByRole('dialog', { name: 'Finish consultation?' });
    await expect(dialog).toContainText('Unsigned e-prescription');
    const cancel = dialog.getByRole('button', { name: 'Resume consultation' });
    await expect(cancel).toBeFocused();
    await capture('finish');
    await cancel.click();
    await expect(dialog).toBeHidden();
    await expect(finish).toBeFocused();
    await expect(prescription).toHaveValue('Discuss analgesia with supervisor.');
    await finish.click();
    await dialog.getByRole('button', { name: 'Finish consultation and view report card' }).click();
    await expect(phases.getByRole('button', { name: 'Debrief' })).toHaveAttribute('aria-current', 'step');
    await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible();
    await capture('report-card');
    await page.getByRole('button', { name: 'View my stats' }).click();
    const recent = page.getByRole('region', { name: 'Consultations' }).getByRole('listitem');
    await expect(recent).toHaveCount(1);
    await expect(recent).toContainText('Nora Weber');
    await expect(recent).toContainText('Text');
    await capture('stats');
    await page.getByRole('button', { name: 'Start next consultation' }).click();
    await expect(page.getByRole('list', { name: 'Appointments' })).toBeVisible();
    await expect(page.locator('.entry-card .streak-badge')).toContainText('1-day streak');
    await page.goto('/?role=teacher');
    await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Submitted consultations' })).toBeVisible();
    await capture('teacher-dashboard');
    expect(reactWarnings).toEqual([]);
  });
}
