import { expect, test, type Locator, type Page } from '@playwright/test';

async function submitConsultation(page: Page, student: string) {
  const api = (path: string, body: unknown) => page.request.post(`/case-api/api/v1${path}`, { data: body });
  const encounter = await (await api('/sessions', { case_id: 'wrist-fall' })).json();
  const path = `/sessions/${encounter.session_id}`;
  await api(`${path}/utterances`, { text: 'How did you hurt it?' });
  await api(`${path}/utterances`, { text: 'Is it broken?' });
  const submitted = await api(`${path}/submission`, { student, notes: 'Fell on steps.', plan: 'management: Rest.', diagnosis: 'Sprain' });
  expect(submitted.status()).toBe(201);
}

test('a teacher reviews a consultation with marks, written feedback and a drawing that persist', async ({ page }) => {
  const student = `Review Student ${Date.now()}`;
  await page.goto('/?engine=local');
  await submitConsultation(page, student);
  await page.getByRole('button', { name: 'Teacher mode' }).first().click();
  await page.getByRole('region', { name: 'Submitted consultations' }).getByRole('combobox').selectOption({ label: student });
  await page.getByRole('button', { name: 'Open review' }).click();
  await page.locator('html').evaluate(element => { element.dataset.theme = 'dark'; });

  const review = page.getByRole('region', { name: new RegExp(student) });
  await expect(review.getByRole('img', { name: '3D face view of Nora Weber' })).toBeVisible();
  await expect(review.getByText('1/4 key facts uncovered')).toBeVisible();
  await expect(review.getByText(/A question that would have uncovered something/)).toBeVisible();
  await expect(review.getByText('Patient would have said:', { exact: false }).first()).toBeVisible();
  for (const bubble of await review.locator('.review-turn').all()) {
    const contrast = await bubble.evaluate(element => {
      const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).reduce((total, channel, index) => {
        const value = Number(channel) / 255;
        return total + [0.2126, 0.7152, 0.0722][index] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      }, 0);
      const background = luminance(getComputedStyle(element).backgroundColor);
      return Math.min(...[element, element.querySelector('.speaker')!].map(node => {
        const text = luminance(getComputedStyle(node).color);
        return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
      }));
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }

  const first = review.locator('.review-exchange').first();
  await first.getByRole('button', { name: '✓ Good' }).click();
  await first.getByRole('button', { name: 'Comment' }).click();
  await first.getByRole('textbox').fill('Good open question.');
  await review.getByLabel('What to improve').fill('Ask about timing and function.');
  await review.getByRole('tab', { name: 'Whiteboard' }).click();
  const board = review.getByRole('img', { name: 'Drawing area' });
  const box = (await board.boundingBox())!;
  // The stroke must reach the server: wait for the save that carries it.
  const savedStroke = page.waitForResponse(response => response.url().endsWith('/feedback') && response.request().method() === 'PUT'
    && response.ok() && (response.request().postDataJSON()?.board?.strokes?.length ?? 0) > 0);
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.55, { steps: 8 });
  await page.mouse.up();
  await expect(review.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await savedStroke;
  await expect(review.locator('.panel-footer')).toHaveText(/^Saved \d/);

  await page.reload();
  await page.getByRole('button', { name: 'Teacher mode' }).first().click();
  const list = page.getByRole('region', { name: 'Submitted consultations' });
  await list.getByRole('combobox').selectOption({ label: student });
  await expect(list.getByText('Reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByLabel('What to improve')).toHaveValue('Ask about timing and function.');
  await expect(page.locator('.review-exchange--good')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: /Comment on: How did you hurt it/ })).toHaveValue('Good open question.');
  await page.getByRole('tab', { name: 'Whiteboard' }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
});

async function expectCenteredZoom(page: Page, viewer: Locator) {
  await expect(viewer).toHaveAttribute('aria-busy', 'false');
  const canvas = viewer.locator('canvas');
  const before = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.wheel(0, -160);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7);
  await page.mouse.wheel(0, 160);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
}

test('wheel zoom stays centered in teacher and student views', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?engine=local');
  await page.getByRole('button', { name: 'Teacher mode' }).click();
  await page.getByRole('button', { name: 'Patient case builder' }).click();
  await expectCenteredZoom(page, page.getByRole('group', { name: '3D full body view of the draft patient' }));
  await page.getByRole('button', { name: 'Student mode' }).click();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expectCenteredZoom(page, page.getByRole('group', { name: '3D full body view of Nora Weber' }));
});
