import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import type { EvaluationPayload, HiddenCue } from '../src/encounter/evaluation';
import { finishConsultation, startConsultation } from './helpers/studentFlow';

test.skip(process.env.TEST_CUE_EVALUATION !== '1', 'Enable the isolated evaluation provider with TEST_CUE_EVALUATION=1');
const concern = 'What worries you about your shift?';
const concernFeedback = `The student followed up by asking “${concern}”.`;
const warning = 'My fingers went numb.';
const work = 'I am worried about my shift.';
// Only model inference is simulated. The app builds its prompt, validates its output and saves it through the real API.
const model = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.url !== '/api/chat') { response.end(JSON.stringify({ models: [{ name: 'browser-fixture:latest' }] })); return; }
  let body = '';
  for await (const chunk of request) body += chunk;
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  const jargonIndex = input.consultation_transcript.findIndex((line: { text: string }) => line.text.includes('scaphoid'));
  const payload: EvaluationPayload = {
    cues_analysis: input.defined_cues.map((cue: HiddenCue & { observed_quotes: string[] }) => ({
      id: cue.id, cue_type: cue.cue_type, quote: cue.observed_quotes[0],
      status: cue.cue_type === 'clinical' ? 'missed' : 'caught',
      explanation: cue.cue_type === 'clinical' ? 'The numbness was not explored.' : concernFeedback,
    })),
    ice_coverage: { ideas: { covered: false, quote: null }, concerns: { covered: true, quote: concern }, expectations: { covered: false, quote: null } },
    jargon_flags: [{ term_used: 'scaphoid', transcript_index: jargonIndex, plain_language_alternative: 'a small bone at the base of the thumb' }],
    rubric_draft: { history_taking: { score: 3, rationale: 'Asked about onset.' },
      communication_and_empathy: { score: 4, rationale: 'Explored work concerns.' },
      examination: { score: 1, rationale: 'No examination recorded.' },
      clinical_reasoning: { score: 2, rationale: 'An alternative was mentioned.' } },
    teacher_feedback_draft: { what_went_well: ['You followed up about work.'], what_to_improve: ['Explore the numbness before moving on.'] },
  };
  response.end(JSON.stringify({ message: { content: JSON.stringify(payload) } }));
});

test.beforeAll(async () => {
  await new Promise<void>(resolve => model.listen(Number(process.env.PW_WEB_PORT ?? 5179) + 10000, '127.0.0.1', resolve));
});
test.afterAll(async () => { if (model.listening) await new Promise<void>(resolve => model.close(() => resolve())); });

test('a teacher-authored cue reaches the student report, reviewed draft and cohort', async ({ page, context }) => {
  test.setTimeout(130000);
  const debriefRequests: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/debrief')) debriefRequests.push(request.url());
  });
  const patient = 'Sam Cue ' + Date.now();
  await page.goto('/?role=teacher&engine=local');
  await page.getByRole('button', { name: 'Patient case builder' }).click();
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await page.getByLabel('Patient name').fill(patient);
  await next.click();
  await page.getByLabel('Case title').fill('Wrist at work');
  await page.getByLabel('Expected diagnosis').fill('Wrist injury');
  await page.getByLabel('Chief complaint').fill('My wrist hurts.');
  await next.click();
  await page.getByLabel('Add interview topic').selectOption('concern');
  await page.getByRole('textbox', { name: 'concern', exact: true }).fill('I might have to miss work.');
  for (const [i, text] of [warning, work].entries()) {
    await page.getByRole('button', { name: 'Add cue', exact: true }).click();
    const cue = page.getByRole('group', { name: `Cue ${i + 1}`, exact: true });
    await cue.getByLabel('Cue text or trigger').fill(text);
    await cue.getByLabel('Where the cue is heard').selectOption('opening');
    await cue.getByLabel('Category').selectOption(i ? 'patient' : 'clinical');
    await cue.getByLabel('Expected student follow-up').fill(i ? 'Ask about work.' : 'Clarify the numbness.');
  }
  await next.click();
  await next.click();
  await page.getByRole('button', { name: 'Publish patient case' }).click();
  await page.getByRole('listitem').filter({ hasText: patient }).getByRole('link', { name: 'Student link' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  await expect(page.getByText(warning, { exact: false })).toHaveCount(0);
  await startConsultation(page);
  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  for (const message of [concern, 'Is the scaphoid sore?']) {
    await input.fill(message);
    await expect(page.getByRole('button', { name: 'Send question' })).toBeEnabled();
    const turn = page.waitForResponse(res => res.url().endsWith('/utterances'));
    await input.press('Enter');
    expect((await turn).ok()).toBeTruthy();
  }
  await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
  await finishConsultation(page);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 880 });
    await expect(page.getByRole('heading', { name: 'Clinical Cues', exact: true })).toBeVisible();
    await expect(page.getByText(concernFeedback, { exact: true })).toBeVisible();
    await expect(page.getByText('a small bone at the base of the thumb', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('region', { name: /ICE framework tracker/i })).toContainText(concern);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect(debriefRequests).toHaveLength(1);
  const student = 'Cue tester ' + Date.now();
  await page.getByLabel('Student name or demo ID').fill(student);
  await page.getByRole('button', { name: 'Submit for teacher review' }).click();
  await expect(page.getByText('Consultation submitted for teacher review.')).toBeVisible();
  const teacher = await context.newPage();
  await teacher.goto('/?role=teacher&engine=local');
  await teacher.getByRole('button', { name: `Open review of ${student}, ${patient}` }).click();
  await expect(teacher.getByRole('region', { name: 'Cue summary' })).toContainText('The numbness was not explored.');
  const generate = teacher.getByRole('button', { name: 'Generate AI Draft' });
  await generate.click();
  const positive = teacher.getByRole('textbox', { name: 'What went well' });
  const improve = teacher.getByRole('textbox', { name: 'What to improve' });
  await expect(positive).toHaveValue('You followed up about work.');
  await expect(improve).toHaveValue('Explore the numbness before moving on.');
  for (const [category, score] of [['History taking', 3], ['Communication and empathy', 4], ['Examination', 1], ['Clinical reasoning', 2]] as const) {
    await expect(teacher.getByRole('group', { name: category, exact: true }).locator(`input[value="${score}"]`)).toBeChecked();
  }
  await expect(teacher.locator('.review-status')).toContainText('Saved');
  await teacher.getByRole('button', { name: 'All submissions' }).click();
  await teacher.getByRole('button', { name: 'Filter unreviewed' }).click();
  const waiting = teacher.getByRole('row').filter({ has: teacher.getByRole('rowheader', { name: student }) });
  await expect(waiting).toContainText('To review');
  await expect(waiting).toContainText('Not graded');
  await waiting.getByRole('button', { name: /Open review/ }).click();
  await expect(teacher.getByText('AI Draft — review before sending')).toBeVisible();
  await positive.fill('My own feedback.');
  await generate.click();
  await expect(positive).toHaveValue('My own feedback.');
  await teacher.getByRole('button', { name: 'Keep my feedback' }).click();
  await teacher.getByRole('button', { name: '+ Clarify differential reasoning' }).click();
  await expect(improve).toHaveValue(/before moving on\.\nExplain which finding/);
  await expect(page.getByRole('region', { name: /Attending physician/i })).not.toContainText('My own feedback.');
  await teacher.getByRole('button', { name: 'Send to student' }).click();
  await expect(teacher.getByRole('button', { name: /Copy student link/ })).toBeVisible();
  await page.getByRole('button', { name: 'Check for review' }).click();
  await expect(page.getByRole('region', { name: /Attending physician/i })).toContainText('My own feedback.');
  await expect(page.getByRole('region', { name: /Attending physician/i })).toContainText('Communication and empathy 4/5');
  await teacher.getByRole('button', { name: 'All submissions' }).click();
  const strip = teacher.getByRole('region', { name: 'Cohort insights' });
  await expect(strip).toContainText('My fingers went numb.');
  await expect(strip).toContainText('Examination');
  await expect(strip.getByRole('button', { name: 'Filter unreviewed' })).toHaveAttribute('aria-pressed', 'true');
  await expect(teacher.getByRole('button', { name: `Open review of ${student}, ${patient}` })).toHaveCount(0);
});
