import { startConsultation } from './helpers/studentFlow';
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

const patientDetails = /\b(Nora|Weber|Maya|Keller|Lena|Ortiz|Sam|Idris|Mia|Dani|Rosa|wrist|ankle|shoulder)\b/i;

test('the Waiting room shows patient cards, and a card opens that patient before the consultation begins', async ({ page }) => {
  await page.goto('/?role=student&engine=local');
  await expect(page.getByRole('heading', { name: 'Waiting room', exact: true })).toBeVisible();
  const cards = page.getByRole('list', { name: 'Patients' });
  for (const name of ['Nora Weber', 'Lena Ortiz', 'Sam Idris']) await expect(cards.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  const samCard = cards.getByRole('button', { name: /Sam Idris/ });
  // Cards carry only the name, the reason for the visit and whether someone may come along.
  await expect(samCard).toHaveText(/^Sam IdrisShoulder pain with overhead use(May come with someone)?$/);
  await expect(samCard).not.toContainText('Rosa');
  await expect(page.getByRole('button', { name: /^(Begin consultation|Accept next patient)$/ })).toHaveCount(0);

  await samCard.click();
  await expect(page.getByRole('heading', { name: 'Sam Idris', exact: true })).toBeVisible();
  await expect(page.getByText('42 years')).toBeVisible();
  await expect(page.locator('.entry-patient-info')).toContainText('Shoulder pain with overhead use');
  await expect(page.locator('.entry-patient-face')).toBeVisible();
  await page.getByRole('button', { name: '← All patients' }).click();
  await expect(cards).toBeVisible();

  await cards.getByRole('button', { name: /Sam Idris/ }).click();
  const session = page.waitForRequest('**/case-api/api/v1/sessions');
  await page.getByRole('button', { name: 'Begin consultation', exact: true }).click();
  expect((await session).postDataJSON().case_id).toBe('shoulder-overhead');
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toBeVisible();
});

test('free practice shows one sliding card and starts the selected patient on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/student?engine=mock');
  const picker = page.getByRole('region', { name: 'Choose a patient' });
  const cards = picker.getByRole('listitem');
  const first = cards.nth(0).getByRole('button');
  const second = cards.nth(1).getByRole('button');
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(second).not.toBeInViewport();
  await picker.getByRole('button', { name: 'Next patient' }).click();
  await expect(second).toBeInViewport({ ratio: 1 });
  await expect(first).not.toBeInViewport();
  await second.press('ArrowLeft');
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport({ ratio: 1 });
  const list = picker.getByRole('list');
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(box.width, 0);
  await expect(second).toBeInViewport({ ratio: 1 });
  await expect(picker.getByText(`Patient 2 of ${personas.length}`)).toBeVisible();
  const name = await second.locator('strong').innerText();
  await second.click();
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.getByRole('region', { name: 'Interview with your patient' }).getByRole('heading')).toHaveText(name);
});

test('Waiting room header controls align on desktop and fit on a phone', async ({ page }) => {
  await page.goto('/?role=student&engine=mock');
  const header = page.locator('header');
  const controls = [header.getByRole('link', { name: 'Virtual Interview Patient' }),
    ...['View my stats', 'My reviews', 'Open settings', /^Switch to (light|dark) mode$/].map(name => header.getByRole('button', { name, exact: true }))];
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
  await page.getByRole('list', { name: 'Patients' }).getByRole('button').first().click();
  await expect(page.getByText('Microphone ready')).toHaveCount(0);
  await expect(page.getByText(/browser will ask for microphone access/i)).toBeVisible();
});

test('a failed start keeps the chosen patient across reload and Voice or Text', async ({ page }) => {
  const sessions = '**/case-api/api/v1/sessions';
  const live = '**/api/voice/encounters';
  const unavailable = { status: 503, json: { detail: 'Case service unavailable', error: 'Case service unavailable' } };
  await page.route(sessions, route => route.fulfill({
    status: 503, json: { detail: 'Cannot load shoulder pain for Sam Idris.' },
  }), { times: 1 });
  await page.goto('/student?engine=local');
  await page.getByRole('list', { name: 'Patients' }).getByRole('button', { name: /Sam Idris/ }).click();
  const start = page.getByRole('button', { name: 'Begin consultation', exact: true });
  const first = page.waitForRequest(sessions);
  await start.click();
  expect((await first).postDataJSON().case_id).toBe('shoulder-overhead');
  await expect(page.getByRole('alert')).toBeVisible();

  await page.reload();
  await expect(start).toBeVisible();
  await page.getByRole('link', { name: 'Voice', exact: true }).click();
  await page.route(live, route => route.fulfill(unavailable), { times: 1 });
  const voice = page.waitForRequest(live);
  await start.click();
  expect((await voice).postDataJSON().case_id).toBe('shoulder-overhead');
  await expect(page.getByRole('alert')).toContainText('Case service unavailable');

  await page.getByRole('link', { name: 'Text', exact: true }).click();
  await page.route(live, route => route.fulfill(unavailable), { times: 1 });
  const text = page.waitForRequest(live);
  await start.click();
  expect((await text).postDataJSON().case_id).toBe('shoulder-overhead');
  await expect(page.getByRole('alert')).toContainText('Case service unavailable');
  const retry = page.waitForResponse(live);
  await page.getByRole('button', { name: 'Retry connection' }).click();
  expect((await retry).request().postDataJSON().case_id).toBe('shoulder-overhead');
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toBeVisible();
});

test('each scripted patient is accepted once per browser before the queue can restart', async ({ page, browser }) => {
  await page.goto('/?role=student&engine=mock');
  const accepted: string[] = [];
  const appointments = page.getByRole('list', { name: 'Patients' }).getByRole('listitem');
  const restart = page.getByRole('button', { name: 'Start new queue' });
  page.on('dialog', dialog => dialog.accept());
  for (let i = 0; i < personas.length; i++) {
    await expect(appointments).toHaveCount(personas.length - i);
    await expect(restart).toHaveCount(0);
    await startConsultation(page);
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
      await expect(otherBrowser.getByRole('list', { name: 'Patients' }).getByRole('listitem')).toHaveCount(personas.length);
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
  await expect(appointments.first().getByRole('button')).toBeEnabled();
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

test('arrows and arrow keys move between patients like a carousel and wrap around', async ({ page }) => {
  await page.goto('/?role=student&engine=mock');
  const cards = page.getByRole('list', { name: 'Patients' }).getByRole('button');
  const count = await cards.count();
  const names = (await cards.allInnerTexts()).map(text => text.split('\n')[0]);
  await cards.first().click();
  const heading = page.locator('.entry-patient-info h1');
  await expect(heading).toHaveText(names[0]);
  await expect(page.getByText(`Patient 1 of ${count}`)).toBeVisible();
  await page.getByRole('button', { name: `Next patient: ${names[1]}` }).click();
  await expect(heading).toHaveText(names[1]);
  await expect(page.locator('.entry-patient-profile')).toHaveAttribute('data-direction', 'next');
  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText(names[0]);
  await page.getByRole('button', { name: `Previous patient: ${names[count - 1]}` }).click();
  await expect(heading).toHaveText(names[count - 1]);
  await expect(page.getByText(`Patient ${count} of ${count}`)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(heading).toHaveText(names[0]);
});

test('the home page opens the hero before the mode chooser and each hub opens directly', async ({ page }) => {
  await page.goto('/?engine=mock');
  await expect(page).toHaveURL('/?engine=mock#hero');
  const start = page.getByRole('link', { name: 'Get started' });
  await start.click();
  await expect(page).toHaveURL('/?engine=mock#choose');
  await page.goBack();
  await expect(start).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'How are you using Cue today?' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Student mode', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  await page.goto('/teacher?engine=mock');
  await expect(page.getByRole('heading', { name: 'Teacher dashboard' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
});
