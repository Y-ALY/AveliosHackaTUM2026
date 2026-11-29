import { test, expect, type Page } from '@playwright/test';
import { finishConsultation, startConsultation } from './helpers/studentFlow';

const latest = (page: Page) => page.locator('.scene-line .current-utterance:visible').last();

test('results visit sits beside the report on desktop and below it on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/student/patients/wrist-fall?engine=local');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  const report = page.getByRole('article', { name: 'Consultation report card' });
  const visit = page.getByRole('region', { name: 'Results visit' });
  await expect(visit).toBeVisible();
  const left = (await report.boundingBox())!;
  const right = (await visit.boundingBox())!;
  expect(right.x).toBeGreaterThan(left.x + left.width);
  expect(right.y).toBeCloseTo(left.y, 0);

  await visit.getByRole('button', { name: 'Start results visit' }).click();
  await expect(visit.getByRole('textbox')).toBeEditable();
  for (const width of [1280, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await visit.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  const above = (await report.boundingBox())!;
  expect((await visit.boundingBox())!.y).toBeGreaterThanOrEqual(above.y + above.height);

  await page.emulateMedia({ media: 'print' });
  await expect(visit).toBeHidden();
  await expect(report).toBeVisible();
});

async function say(page: Page, text: string, reply: string | RegExp) {
  const field = page.getByRole('textbox', { name: 'Your question to the patient' });
  await expect(field).toBeEnabled();
  await field.fill(text);
  await field.press('Enter');
  await expect(latest(page)).toContainText(reply);
}

test('the student goes back with the X-ray, breaks the news to Nora and gets a SPIKES review', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await say(page, 'What happened?', 'wet steps');
  const phases = page.getByRole('navigation', { name: 'Consultation phases' });
  await phases.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('button', { name: 'The X-ray is back: tell Nora' }).click();

  // Back in Talk with the report the patient has not heard.
  const brief = page.getByRole('complementary', { name: 'Imaging result to give the patient' });
  await expect(brief).toContainText('Undisplaced fracture through the waist of the right scaphoid');
  await say(page, 'Hi Nora, is now a good time to talk about the results?', "Yes, now's fine.");
  await say(page, 'What do you understand about why we did the X-ray?', 'hoping it\'s just a bad sprain');
  await say(page, 'Would you like me to go through the results in detail?', 'Just tell me straight.');
  await say(page, "I'm afraid it's not the news we were hoping for. The X-ray shows a crack in a small bone at the base of your thumb, "
    + 'the scaphoid, which means the bone is broken.', 'So it is broken.');
  // She takes the news in: her face shows it (and a live voice sounds it).
  await expect(page.getByRole('img', { name: /face view of Nora/ })).toHaveAttribute('aria-description', /expression is distressed/);
  await say(page, 'I can see this is a lot to take in.', "can't really afford weeks off work");
  await say(page, "You'll need a cast for about six weeks, and I'll write you a sick note so you can take time off work or do light duties.",
    'I can live with that');
  await say(page, 'Does that make sense? Any questions?', 'will it heal properly?');

  await phases.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await expect(page.getByRole('button', { name: /is back: tell Nora/ })).toHaveCount(0);
  await finishConsultation(page);
  const section = page.locator('#debrief-bad-news');
  await expect(section).toContainText('7 of 7 steps met');
  await expect(section).toContainText('The patient settled.');
  await expect(section).toContainText('Turn 3: “What do you understand about why we did the X-ray?”');
  await expect(section).toContainText('News given at turn 5, after 3 turns of preparation.');
});

test('blunt news with jargon is reviewed with the moments to practise', async ({ page }) => {
  await page.goto('/?role=student&engine=local&patient=shoulder-overhead');
  await startConsultation(page);
  const phases = page.getByRole('navigation', { name: 'Consultation phases' });
  await phases.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await page.getByRole('button', { name: 'The ultrasound is back: tell Sam' }).click();
  await say(page, 'The ultrasound shows a partial-thickness supraspinatus tear.', "I'm afraid I don't know what supraspinatus means.");
  await say(page, 'You need physio for a few months.', 'still processing');
  await phases.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  const section = page.locator('#debrief-bad-news');
  await expect(section).toContainText('landed hard');
  await expect(section).toContainText('Unexplained terms: partial-thickness, supraspinatus.');
  await expect(section).toContainText('moved on while the patient was upset: “You need physio for a few months.”');
  await expect(section).toContainText('Give a warning shot');
});
