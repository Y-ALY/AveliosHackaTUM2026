import { expect, test } from '@playwright/test';

// Sam's shoulder case: an authored aside the student moves past, and Rosa's worry about shelving shifts that they explore.
test('the teacher review tags patient and companion cues with whether the student picked them up', async ({ page }, testInfo) => {
  await page.goto('/?role=student&engine=local');
  const api = (path: string, body: unknown) => page.request.post(`/case-api/api/v1${path}`, { data: body });
  const encounter = await (await api('/sessions', { case_id: 'shoulder-overhead', companion: true })).json();
  const path = `/sessions/${encounter.session_id}`;
  const turns = [];
  for (const text of ['What brings you in today?', 'When did it start?', 'Rosa, what is he most worried about?', 'Tell me more about the shelving shifts.']) {
    turns.push(await (await api(`${path}/utterances`, { text })).json());
  }
  const student = `Cues ${Date.now()}`;
  expect((await api(`${path}/submission`, { student, notes: '', plan: '', diagnosis: 'Rotator cuff' })).status()).toBe(201);
  testInfo.attach('turns', { body: JSON.stringify(turns, null, 2), contentType: 'application/json' });

  await page.goto('/?role=teacher&engine=local');
  const list = page.getByRole('region', { name: 'Submitted consultations' });
  await list.getByRole('searchbox', { name: 'Search' }).fill(student);
  await list.getByRole('row', { name: new RegExp(student) }).getByRole('button').first().click();

  const summary = page.getByRole('region', { name: 'Summary', exact: true });
  await expect(summary).toContainText('Cue highlights');
  const cues = page.locator('.review-cue');
  await expect(cues.filter({ hasText: 'Rosa cue' })).toContainText('Picked up');
  await expect(cues.filter({ hasText: 'Rosa cue' })).toContainText('full shelving shifts');
  await expect(cues.filter({ hasText: 'Aside' })).toContainText('Glossed over');
  await expect(cues).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('teacher-cues.png'), fullPage: true });
});

test('the student debrief splits missed and caught cues into clinical and patient cues', async ({ page }, testInfo) => {
  await page.goto('/?engine=local&debrief=fixture');
  const section = page.getByRole('region', { name: 'Missed & caught cues' });
  await expect(section.getByRole('heading', { name: 'Clinical cues' })).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Patient cues' })).toBeVisible();
  await expect(section).toContainText('Caught');
  await page.screenshot({ path: testInfo.outputPath('student-cues.png'), fullPage: true });
});
