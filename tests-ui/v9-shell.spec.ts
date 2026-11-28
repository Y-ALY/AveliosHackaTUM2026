import { expect, test } from '@playwright/test';
import { auditLayout } from './helpers/layoutAudit';

test.use({ viewport: { width: 1300, height: 900 } });

for (const phase of ['Talk', 'Examine', 'Plan', 'Debrief']) {
  test.describe(phase, () => {
    test.fixme(phase === 'Examine', 'Task 4 migrates the Examine screen to the type scale.');
    test.fixme(phase === 'Plan', 'Task 5 migrates the Plan screen to the type scale.');
    test.fixme(phase === 'Debrief', 'Task 6 migrates the Debrief screen to the type scale.');

    test('every phase uses the five sizes and keeps text inside its box', async ({ page }) => {
      await page.goto('/?engine=local');
      await page.getByRole('button', { name: 'Begin consultation' }).click();
      await expect(page.locator('.scene-line')).toContainText('my right wrist');
      const tab = page.getByRole('navigation', { name: 'Consultation phases' }).getByRole('button', { name: phase, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'step');
      await expect(page.locator('.demo-banner, .engine-picker, .eyebrow, .app-footer, .step-number')).toHaveCount(0);
      const { sizes, overflow } = await auditLayout(page);
      expect(sizes).toContain(16);
      expect(sizes.filter(size => ![13, 16, 20, 24, 36].includes(size))).toEqual([]);
      expect(overflow).toEqual([]);
    });
  });
}
