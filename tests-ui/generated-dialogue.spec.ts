import { expect, test } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';

test.skip(process.env.TEST_GENERATED_DIALOGUE !== '1', 'Requires a real local dialogue model');

test('a teacher-created patient uses its own saved case in the browser', async ({ page }) => {
  test.setTimeout(195000);
  const created = await page.request.post('/case-api/api/v1/teaching/cases', { data: {
    patient_name: 'Taylor Demo', age: 44, title: 'Heel discomfort',
    template_id: 'ankle-twist', diagnosis: 'Private instructor diagnosis', opening: 'Hello.',
    complaint: 'My left heel hurts.', style: 'reserved', personality: 'Quiet, answers briefly.',
    resting_pain: 2, history: { mechanism: 'I stepped off a curb and landed on my left heel.' },
    expected_facts: ['chief_complaint', 'mechanism'],
    regional_findings: {}, measurements: {},
  } });
  expect(created.status(), await created.text()).toBe(201);
  const patient = await created.json();
  await page.goto(`/?role=student&engine=local&patient=${patient.id}`);
  await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Dialogue model ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await startConsultation(page);
  await expect(page.getByRole('heading', { name: 'Taylor Demo' })).toBeVisible();
  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  const posted = page.waitForResponse(response => response.url().endsWith('/utterances'), { timeout: 175000 });
  await input.fill('What brings you in?');
  await page.getByRole('button', { name: 'Send question', exact: true }).click();
  const response = await posted;
  expect(response.ok()).toBe(true);
  const turn = await response.json();
  expect(turn.interpreter).toBe('generated');
  expect(turn.facts_revealed).toContain('chief_complaint');
  expect(turn.reply.text).toMatch(/left heel/i);
  const followUp = page.waitForResponse(response => response.url().endsWith('/utterances'), { timeout: 175000 });
  await input.fill('why');
  await page.getByRole('button', { name: 'Send question', exact: true }).click();
  const followUpResponse = await followUp;
  expect(followUpResponse.ok()).toBe(true);
  const reason = await followUpResponse.json();
  expect(reason.interpreter).toBe('generated');
  expect(reason.facts_revealed).toEqual(['mechanism']);
  expect(reason.reply.text).toMatch(/curb/i);
  await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Transcript' })).toContainText(turn.reply.text);
  const state = await (await page.request.get(response.url().replace(/\/utterances$/, ''))).json();
  expect(state.dialogue.mode).toBe('generated');
  expect(state.history).toEqual([turn, reason]);
});
