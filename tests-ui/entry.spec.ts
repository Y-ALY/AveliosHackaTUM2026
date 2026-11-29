import { signInStudent } from './helpers/studentFlow';
import { expect, test } from '@playwright/test';

for (const width of [1280, 320]) {
  test(`the sign-in fields, role buttons and student streak fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/?engine=mock');
    const form = page.getByRole('form', { name: 'Sign in' });
    await expect(form.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(form).toBeInViewport({ ratio: 1 });
    expect((await form.boundingBox())!.width).toBeLessThanOrEqual(512);
    for (const name of ['Name', 'Password']) {
      const label = form.getByText(name, { exact: true });
      await expect(label).toBeVisible();
      const labelBox = (await label.boundingBox())!;
      const fieldBox = (await form.getByLabel(name, { exact: true }).boundingBox())!;
      expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(fieldBox.y);
    }

    const student = (await form.getByRole('button', { name: 'Sign in as student' }).boundingBox())!;
    const teacher = (await form.getByRole('button', { name: 'Sign in as teacher' }).boundingBox())!;
    expect(student.width).toBeCloseTo(teacher.width, 0);
    expect(student.height).toBeCloseTo(teacher.height, 0);
    if (width === 320) {
      const field = (await form.getByLabel('Name', { exact: true }).boundingBox())!;
      expect(student.x).toBeCloseTo(field.x, 0);
      expect(student.width).toBeCloseTo(field.width, 0);
      expect(teacher.x).toBeCloseTo(student.x, 0);
      expect(teacher.y).toBeGreaterThan(student.y + student.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    } else {
      expect(teacher.y).toBeCloseTo(student.y, 0);
      expect(teacher.x).toBeGreaterThan(student.x + student.width);
    }

    const practice = form.getByRole('region', { name: 'Student practice streak' });
    await expect(practice.getByRole('heading', { name: 'Student practice streak' })).toBeVisible();
    await expect(practice.getByText('No active streak', { exact: true })).toBeVisible();
    expect((await practice.boundingBox())!.y).toBeGreaterThanOrEqual(teacher.y + teacher.height);
  });
}

test('student sign-in shows the practice streak and sign-out survives a reload', async ({ page }) => {
  await page.goto('/?engine=mock');
  await signInStudent(page);
  await expect(page.getByRole('heading', { name: 'Nora Weber, 29' })).toBeVisible();
  await expect(page.locator('.entry-card .streak-badge')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('teacher sign-in opens the dashboard without a streak', async ({ page }) => {
  await page.goto('/?engine=mock');
  await page.getByLabel('Name', { exact: true }).fill('Alex Teacher');
  await page.getByRole('button', { name: 'Sign in as teacher' }).click();
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  await expect(page.locator('.streak-badge')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Patient case builder' })).toBeVisible();
});

for (const [role, heading] of [['student', 'Nora Weber, 29'], ['teacher', 'Teacher dashboard']]) {
  test(`the ${role} query bypasses sign-in and sign-out clears it`, async ({ page }) => {
    await page.goto(`/?engine=mock&role=${role}`);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(new URL(page.url()).searchParams.has('role')).toBe(false);
  });
}

test('the handoff names the next patient and starts the consultation', async ({ page }) => {
  await page.goto('/?engine=local');
  await signInStudent(page);
  await expect(page.getByRole('heading', { name: 'Nora Weber, 29' })).toHaveCSS('font-size', '36px');
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.', { timeout: 20000 });
});

test('another patient can be chosen before beginning', async ({ page }) => {
  await page.goto('/?role=student&engine=live');
  const choose = page.getByRole('button', { name: 'Choose another patient' });
  await expect(choose).toBeVisible();
  await choose.click();
  await page.getByRole('radiogroup', { name: 'Patients' }).getByRole('radio', { name: 'Lena Ortiz · 24' }).check();
  await page.getByRole('button', { name: 'Close patients' }).click();
  await expect(page.getByRole('heading', { name: 'Lena Ortiz, 24' })).toBeVisible();
  await page.getByRole('link', { name: 'Text', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lena Ortiz, 24' })).toBeVisible();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.', { timeout: 20000 });
});

test('voice mode never claims the microphone is ready before connecting', async ({ page }) => {
  await page.goto('/?role=student&engine=live');
  await expect(page.getByText('Microphone ready')).toHaveCount(0);
  await expect(page.getByText('Voice: your browser will ask for microphone access when you begin. You can switch to text any time.')).toBeVisible();
});

test('a failed connection can be retried from the handoff', async ({ page }) => {
  await page.route('**/case-api/api/v1/sessions', route => route.fulfill({
    status: 503, json: { detail: 'Case service unavailable' },
  }), { times: 1 });
  await page.goto('/?role=student&engine=local');
  const begin = page.getByRole('button', { name: 'Begin consultation' });
  await expect(begin).toBeVisible();
  await begin.click();
  await expect(page.getByRole('alert')).toContainText('Case service unavailable');
  await page.getByRole('button', { name: 'Retry connection' }).click();
  await expect(page.locator('.scene-line')).toContainText('Hello.');
});

test('a patient who was kept waiting can be chosen and opens curtly', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  const mood = page.getByRole('radiogroup', { name: 'How the patient arrives' });
  await expect(mood.getByRole('radio', { name: 'Calm' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/has been waiting/)).toHaveCount(0);
  await mood.getByRole('radio', { name: 'Kept waiting' }).click();
  await expect(page.getByText('Nora has been waiting for over an hour and a half and is running out of patience.')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('mood')).toBe('irritated');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.locator('.scene-line')).toContainText('Finally.', { timeout: 20000 });
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill("I'm so sorry about the long wait.");
  await question.press('Enter');
  await expect(page.locator('.scene-line')).toContainText("Thanks. Sorry, I'm just fed up with waiting.", { timeout: 20000 });
});
