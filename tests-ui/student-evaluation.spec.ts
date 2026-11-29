import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { finishConsultation, startConsultation } from './helpers/studentFlow';
import { voiceBrowser } from './helpers/voiceBrowser';
import type { EvaluationRequest } from '../src/encounter/evaluation';

test.use(voiceBrowser);

test('the student can retry an evaluation, submit its evidence, and read only released grades and highlights', async ({ page, request }) => {
  const evaluations: EvaluationRequest[] = [];
  const teacherReads: string[] = [];
  page.on('request', req => { if (req.url().includes('/teaching/submissions/')) teacherReads.push(req.url()); });
  const question = 'Do you have paresthesia?';
  await page.route('**/sessions/*/evaluation', route => {
    evaluations.push(route.request().postDataJSON());
    return evaluations.length === 1 ? route.fulfill({ status: 503, json: { detail: 'Offline' } }) : route.fulfill({ json: {
      cues_analysis: [],
      jargon_flags: [{ term_used: 'paresthesia', transcript_index: 1, plain_language_alternative: 'pins and needles' }],
      ice_coverage: { ideas: { covered: false, quote: null }, concerns: { covered: false, quote: null }, expectations: { covered: false, quote: null } },
    } });
  });
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  const created = page.waitForResponse(res => res.url().endsWith('/api/v1/sessions') && res.status() === 201);
  await startConsultation(page);
  const id = (await (await created).json()).session_id;
  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  await input.fill(question);
  const answered = page.waitForResponse(res => res.url().endsWith('/utterances'));
  await input.press('Enter');
  expect((await answered).ok()).toBe(true);
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  const practice = page.getByRole('region', { name: 'Next practice' });
  await expect(practice).toContainText(question);
  await expect(practice).toContainText('pins and needles or tingling');
  await page.getByRole('button', { name: 'Retry evaluation' }).click();
  await expect(page.getByRole('region', { name: /Jargon & empathy/ })).toContainText('pins and needles');
  await expect(page.getByRole('region', { name: /Jargon & empathy/ })).toContainText(question);
  expect(evaluations).toHaveLength(2);
  expect(evaluations[0]).toEqual(evaluations[1]);
  expect(evaluations[0].transcript_refs).toEqual([
    { sequence: 0, speaker: 'patient' }, { sequence: 1, speaker: 'student' }, { sequence: 1, speaker: 'patient' },
  ]);
  for (const width of [1200, 375]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.getByRole('region', { name: 'Summary', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Transcript', exact: true })).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Clinical Cues', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Patient Cues', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: /ICE framework/ })).toContainText('Expectations Not covered');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByLabel('Student name or demo ID').fill('Evidence ' + id);
  const submission = page.waitForRequest(req => req.url().endsWith('/submission'));
  await page.getByRole('button', { name: 'Submit for teacher review' }).click();
  expect((await submission).postDataJSON()).toEqual({ student: 'Evidence ' + id, ...evaluations[0] });
  await expect(page.getByText('Consultation submitted for teacher review.')).toBeVisible();

  const attending = page.getByRole('region', { name: /Attending physician/ });
  const url = '/case-api/api/v1/teaching/submissions/' + id;
  expect((await request.put(url + '/feedback', { data: {
    went_well: 'You used a focused question.', grade: { scores: { history: 4 } },
    annotations: [{ id: randomUUID(), sequence: 1, speaker: 'student', start: 0, end: question.length, kind: 'highlight', follow_up: 'Check understanding next time.' }],
  } })).ok()).toBe(true);
  const unpublished = page.waitForResponse(res => res.url().includes('/teaching/reviews/' + id));
  await attending.getByRole('button', { name: 'Check for review' }).click();
  expect((await unpublished).status()).toBe(404);
  await expect(attending).not.toContainText('You used a focused question.');
  expect((await request.post(url + '/send')).ok()).toBe(true);
  await attending.getByRole('button', { name: 'Check for review' }).click();
  await expect(attending).toContainText('History taking 4/5');
  await expect(attending).toContainText('You used a focused question.');
  await expect(attending.locator('q')).toHaveText(question);
  await expect(attending).toContainText('Check understanding next time.');
  await page.emulateMedia({ media: 'print' });
  await expect(attending).toBeVisible();
  await expect(page.getByText('No diagnosis submitted.', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Transcript', exact: true })).toBeHidden();
  expect(teacherReads).toEqual([]);
});
