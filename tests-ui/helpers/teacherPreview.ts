import type { Page } from '@playwright/test';

// Inject the existing reserved report entry point into the test build only.
export async function enableTeacherPreview(page: Page) {
  await page.route(/\/src\/App\.tsx(?:\?|$)/, async route => {
    const response = await route.fetch();
    const original = await response.text();
    const body = original.replace('{ onPhase: changePhase }',
      "{ onPhase: (window.openTeacherPreview = () => changePhase('debrief'), changePhase) }");
    if (body === original) throw new Error('Teacher preview hook was not found');
    await route.fulfill({ response, body });
  });
}

export async function openTeacherPreview(page: Page) {
  await page.evaluate(() => (window as Window & { openTeacherPreview(): void }).openTeacherPreview());
}
