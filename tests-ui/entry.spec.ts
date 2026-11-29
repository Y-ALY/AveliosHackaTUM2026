import { signInStudent } from './helpers/studentFlow';
import { expect, test } from '@playwright/test';
import { personas } from '../src/personas';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

for (const width of [1280, 320]) {
  test(`the mode chooser fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#choose');
    await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
    const studentLink = page.getByRole('link', { name: 'Student mode', exact: true });
    const teacherLink = page.getByRole('link', { name: 'Teacher mode', exact: true });
    await expect(studentLink).toBeInViewport({ ratio: 1 });
    await expect(teacherLink).toBeInViewport({ ratio: 1 });
    const student = (await studentLink.boundingBox())!;
    const teacher = (await teacherLink.boundingBox())!;
    expect(student.width).toBeCloseTo(teacher.width, 0);
    if (width === 320) {
      expect(teacher.x).toBeCloseTo(student.x, 0);
      expect(teacher.y).toBeGreaterThan(student.y + student.height);
    } else {
      expect(teacher.y).toBeCloseTo(student.y, 0);
      expect(teacher.x).toBeGreaterThan(student.x + student.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('the Student mode link opens the waiting room and browser Back returns to the chooser', async ({ page }) => {
  await page.goto('/?engine=mock#choose');
  const studentLink = page.getByRole('link', { name: 'Student mode', exact: true });
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(studentLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/student\?engine=mock$/);
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  await expect(page.locator('.entry-card .streak-badge')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
  await page.reload();
  await expect(studentLink).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
});

test('the Teacher mode link opens the dashboard without a streak', async ({ page }) => {
  await page.goto('/#choose');
  await page.getByRole('link', { name: 'Teacher mode', exact: true }).click();
  await expect(page).toHaveURL(/\/teacher$/);
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.streak-badge')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Patient case builder' })).toBeVisible();
});

for (const [role, heading] of [['student', 'Waiting room'], ['teacher', 'Teacher dashboard']]) {
  test(`the legacy ${role} URL opens its mode and the Cue logo returns to the chooser`, async ({ page }) => {
    await page.goto(`/?engine=mock&role=${role}`);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${role}\\?engine=mock$`));
    await page.getByRole('link', { name: 'Cue: choose student or teacher mode' }).click();
    await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
    const url = new URL(page.url());
    expect(url.pathname).toBe('/');
    expect(url.searchParams.has('role')).toBe(false);
  });
}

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
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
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

for (const [role, heading] of [['student', 'Waiting room'], ['teacher', 'Teacher dashboard']]) {
  test(`the ${role} query bypasses sign-in and sign-out clears it`, async ({ page }) => {
    await page.goto(`/?engine=mock&role=${role}`);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(new URL(page.url()).searchParams.has('role')).toBe(false);
  });
}

const patientDetails = /\b(Nora|Weber|Lena|Ortiz|Sam|Idris|Mia|Dani|Rosa|wrist|ankle|shoulder)\b/i;

test('the Waiting room and its settings keep the queued patient anonymous', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await expect(page.getByRole('heading', { name: 'Waiting room', exact: true })).toBeVisible();
  const accept = page.getByRole('button', { name: 'Accept next patient', exact: true });
  await expect(accept).toHaveCount(1);
  await expect(accept).toBeEnabled();
  await expect(page.getByRole('button', { name: /choose another patient|begin consultation/i })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toHaveCount(0);
  expect(await page.locator('body').ariaSnapshot()).not.toMatch(patientDetails);
  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('link', { name: 'Case text' })).toBeVisible();
  expect(await settings.ariaSnapshot()).not.toMatch(patientDetails);
  for (const href of await page.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')!))) {
    expect(new URL(href, page.url()).searchParams.has('patient')).toBe(false);
  }
  await settings.getByRole('button', { name: 'Close settings' }).click();
  expect(await page.locator('body').innerText()).not.toMatch(patientDetails);
});

test('Waiting room header controls align on desktop and fit on a phone', async ({ page }) => {
  await page.goto('/?role=student&engine=mock');
  const header = page.locator('header');
  const controls = [header.getByRole('link', { name: 'Virtual Interview Patient' }),
    ...['View my stats', 'My reviews', 'Open settings', 'Sign out'].map(name => header.getByRole('button', { name, exact: true }))];
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    await expect(header).toBeInViewport({ ratio: 1 });
    const bounds = (await header.boundingBox())!;
    const boxes = await Promise.all(controls.map(async control => {
      await expect(control).toBeInViewport({ ratio: 1 });
      return (await control.boundingBox())!;
    }));
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(bounds.x);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      expect(box.y).toBeGreaterThanOrEqual(bounds.y);
      expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height);
      if (width === 1440) {
        expect(Math.abs(box.y + box.height / 2 - boxes[0].y - boxes[0].height / 2)).toBeLessThanOrEqual(1);
      }
    }
  }
});

test('a student assignment stays blind and starts its assigned case after switching modes', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=ankle-twist');
  for (const mode of ['Voice', 'Text']) {
    await page.getByRole('link', { name: mode, exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(patientDetails);
  }
  const response = page.waitForResponse('**/api/voice/encounters');
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  expect((await response).request().postDataJSON().case_id).toBe('ankle-twist');
  await expect(page.getByRole('heading', { name: 'Lena Ortiz', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View case handoff' }).click();
  await expect(page.getByRole('button', { name: 'Continue consultation with Lena Ortiz' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept next patient' })).toHaveCount(0);
});

test('voice mode never claims the microphone is ready before connecting', async ({ page }) => {
  await page.goto('/?role=student&engine=live');
  await expect(page.getByText('Microphone ready')).toHaveCount(0);
  await expect(page.getByText(/browser will ask for microphone access/i)).toBeVisible();
});

test('a failed acceptance keeps the same patient across sign-ins, reload and Voice or Text', async ({ page }) => {
  const sessions = '**/case-api/api/v1/sessions';
  const live = '**/api/voice/encounters';
  const unavailable = { status: 503, json: { detail: 'Case service unavailable', error: 'Case service unavailable' } };
  await page.route(sessions, route => route.fulfill({
    status: 503, json: { detail: 'Cannot load wrist injury for Nora Weber.' },
  }), { times: 1 });
  await page.goto('/?engine=local');
  await signInStudent(page, 'First student');
  const acceptance = page.getByRole('button', { name: 'Accept next patient' });
  const appointments = page.getByRole('list', { name: 'Appointments' }).getByRole('listitem');
  await expect(appointments.first()).toBeVisible();
  const original = await appointments.allInnerTexts();
  const first = page.waitForRequest(sessions);
  await acceptance.click();
  const expectedId = (await first).postDataJSON().case_id;
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await page.getByRole('alert').innerText()).not.toMatch(patientDetails);

  // A second student taking a case on this browser must leave the first student's place intact.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signInStudent(page, 'Second student');
  await acceptance.click();
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signInStudent(page, 'First student');
  await page.reload();
  await expect(appointments).toHaveText(original, { useInnerText: true });
  await page.getByRole('link', { name: 'Voice', exact: true }).click();
  await page.route(live, route => route.fulfill(unavailable), { times: 1 });
  const voice = page.waitForRequest(live);
  await acceptance.click();
  expect((await voice).postDataJSON().case_id).toBe(expectedId);
  await expect(page.getByRole('alert')).toContainText('Case service unavailable');

  await page.getByRole('link', { name: 'Text', exact: true }).click();
  await page.route(live, route => route.fulfill(unavailable), { times: 1 });
  const text = page.waitForRequest(live);
  await acceptance.click();
  expect((await text).postDataJSON().case_id).toBe(expectedId);
  await expect(page.getByRole('alert')).toContainText('Case service unavailable');
  const retry = page.waitForResponse(live);
  await page.getByRole('button', { name: 'Retry connection' }).click();
  expect((await retry).request().postDataJSON().case_id).toBe(expectedId);
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toBeVisible();
});

test('each scripted patient is accepted once per browser before the queue can restart', async ({ page, browser }) => {
  await page.goto('/?role=student&engine=mock');
  const accepted: string[] = [];
  const appointments = page.getByRole('list', { name: 'Appointments' }).getByRole('listitem');
  const restart = page.getByRole('button', { name: 'Start new queue' });
  page.on('dialog', dialog => dialog.accept());
  for (let i = 0; i < personas.length; i++) {
    await expect(appointments).toHaveCount(personas.length - i);
    await expect(restart).toHaveCount(0);
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    const heading = page.getByRole('region', { name: 'Interview with your patient' }).getByRole('heading');
    await expect(heading).toBeVisible();
    const name = await heading.innerText();
    accepted.push(name);
    if (i === 0) {
      await page.getByRole('button', { name: 'View case handoff' }).click();
      await expect(page.getByRole('button', { name: 'Accept next patient' })).toHaveCount(0);
      await page.getByRole('button', { name: `Continue consultation with ${name}` }).click();
      await expect(heading).toHaveText(name);

      const otherBrowser = await browser.newPage();
      await otherBrowser.goto('/student?engine=mock');
      await expect(otherBrowser.getByRole('list', { name: 'Appointments' }).getByRole('listitem')).toHaveCount(personas.length);
      await otherBrowser.close();
    }
    await page.goto('/student?engine=mock');
  }
  const names = personas.map(patient => patient.name);
  expect(accepted.sort()).toEqual([...names].sort());
  await expect(appointments).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept next patient' })).toHaveCount(0);
  await restart.click();
  await expect(appointments).toHaveCount(personas.length);
  await expect(page.getByRole('button', { name: 'Accept next patient' })).toBeEnabled();
});

test('the kept-waiting practice setting changes the opening and the response to an apology', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await page.getByRole('button', { name: 'Open settings' }).click();
  const mood = page.getByRole('radiogroup', { name: 'How the patient arrives' });
  await expect(mood.getByRole('radio', { name: 'Calm' })).toBeChecked();
  await mood.getByRole('radio', { name: 'Kept waiting' }).click();
  expect(await page.getByRole('dialog', { name: 'Settings' }).innerText()).not.toMatch(patientDetails);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Accept next patient' }).click();
  await expect(page.locator('.scene-line')).toContainText('Finally.', { timeout: 20000 });
  const question = page.getByRole('textbox', { name: 'Your question to the patient' });
  await question.fill("I'm so sorry about the long wait.");
  await question.press('Enter');
  await expect(page.locator('.scene-line')).toContainText("Thanks. Sorry, I'm just fed up with waiting.", { timeout: 20000 });
});
