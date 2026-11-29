import { expect, test } from '@playwright/test';

// A case published in the patient builder must reach students in free practice, not only through an assignment link.
test('a published patient appears in the free-practice picker and starts with its builder personality', async ({ page }) => {
  const name = `Builder Patient ${Date.now()}`;
  const published = await page.request.post('/case-api/api/v1/teaching/cases', { data: {
    patient_name: name, age: 38, title: 'Sore wrist after a fall', template_id: 'ankle-twist', diagnosis: 'Wrist sprain',
    opening: 'Hello.', complaint: 'My wrist hurts.', resting_pain: 3,
    history: { medications: "I haven't taken anything." },
    expected_facts: ['chief_complaint'], regional_findings: {}, measurements: {},
    personality_preset: 'worried', starting_trust: 52,
  } });
  expect(published.status()).toBe(201);
  const { id } = await published.json();

  await page.goto('/student?engine=local');
  const picker = page.getByRole('list', { name: 'Patients' });
  await expect(picker.getByRole('button', { name: new RegExp(name) })).toBeAttached();
  await expect(picker.getByRole('button', { name: new RegExp(name) })).toContainText('Sore wrist after a fall');

  await page.goto(`/student/patients/${id}?engine=local`);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  const session = page.waitForResponse(response => response.url().endsWith('/api/v1/sessions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Begin consultation', exact: true }).click();
  const started = await (await session).json();
  expect(started.case.id).toBe(id);
  expect(started.personality).toEqual({ archetype: 'anxious', label: 'Anxious', starting_trust: 52 });
  await expect(page.getByRole('navigation', { name: 'Consultation phases' })).toBeVisible();
});
