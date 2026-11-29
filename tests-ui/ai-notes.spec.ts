import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type Request } from '@playwright/test';
import { exportSession, finishConsultation, startConsultation } from './helpers/studentFlow';
import { voiceBrowser } from './helpers/voiceBrowser';

test.use(voiceBrowser);

const manual = 'Manual note: follow up on the wrist examination.';
const edited = 'Student reviewed: wrist pain after the fall.';
const generated = 'The patient reports wrist pain.';
const localNotes = '**/api/student-tools/notes';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const chart = (page: Page) => page.getByLabel('Clinical notes', { exact: true });

async function exportedChart(page: Page) {
  const download = await exportSession(page);
  return readFile((await download.path())!, 'utf8');
}

async function enter(page: Page, query = 'engine=local') {
  await page.goto('/?' + query + '#choose');
  await page.getByRole('link', { name: 'Student mode' }).click();
}

async function ask(page: Page, question: string) {
  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  await input.fill(question);
  const answered = page.waitForResponse(res => res.url().endsWith('/utterances') && res.ok());
  await input.press('Enter');
  const { reply } = await (await answered).json();
  await expect(page.locator('.scene-line')).toContainText(reply.text);
  return reply.text as string;
}

test('saved profiles survive a fresh tab and only the selected provider receives the current patient’s discussion', async ({ page, context, baseURL }) => {
  const key = 'fake-notes-key-for-playwright';
  const otherKey = 'fake-spare-provider-key';
  const appOrigin = new URL(baseURL!).origin;
  const calls: Request[] = [];
  const traffic: string[] = [];
  page.on('framenavigated', frame => traffic.push(frame.url()));
  context.on('request', req => {
    traffic.push(req.url());
    if (new URL(req.url()).origin === appOrigin) traffic.push(JSON.stringify(req.headers()), req.postData() ?? '');
  });
  await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== appOrigin, route => {
    calls.push(route.request());
    const content = JSON.stringify({ points: [{ text: 'Ankle history reviewed.', sources: [3] }] });
    return route.fulfill({ json: { choices: [{ message: { content } }] } });
  });
  await context.route(localNotes, route => { calls.push(route.request()); return route.fulfill({ status: 503 }); });
  await enter(page);
  await button(page, 'Open settings').click();
  const row = (name: string, tab = page) => tab.getByRole('list', { name: 'Available connections' }).getByRole('listitem').filter({ hasText: name });
  await expect(row('Built-in Ollama')).toContainText('Default');
  for (const [label, provider, model, secret] of [
    ['Spare', 'openai', 'spare-model', otherKey], ['My rounds', 'groq', 'before-edit', key],
  ]) {
    await button(page, 'Add connection').click();
    await page.getByLabel('Profile name').fill(label);
    await page.getByLabel('Provider', { exact: true }).selectOption(provider);
    await page.getByLabel('Model ID').fill(model);
    await expect(page.getByLabel('API key', { exact: true })).toHaveAttribute('type', 'password');
    await page.getByLabel('API key', { exact: true }).fill(secret);
    await button(page, 'Save connection').click();
  }
  await button(page, 'Edit My rounds').click();
  await page.getByLabel('Model ID').fill('rounds-model');
  await button(page, 'Save connection').click();
  await button(page, 'Use My rounds as default').press('Enter');
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeFocused();
  const fresh = await context.newPage();
  await enter(fresh);
  await button(fresh, 'Open settings').click();
  await expect(row('My rounds', fresh)).toContainText(/rounds-model.*Default/);
  await expect(row('Spare', fresh)).toContainText('spare-model');
  await fresh.close();
  await button(page, 'Close settings').click();
  await page.goto('/student?engine=local&patient=wrist-fall');
  await startConsultation(page);
  const previousQuestion = 'What were you doing just before you put your hand out?';
  const previousReply = await ask(page, previousQuestion);
  await button(page, 'Open notes').click();
  await chart(page).fill('Nora-only chart entry.');
  await button(page, 'Close notes').click();
  await button(page, 'Prescribe').click();
  await finishConsultation(page);
  await button(page, 'View my stats').click();
  await button(page, 'Start next consultation').click();
  await page.goto('/student?engine=local&patient=ankle-twist');
  await startConsultation(page);
  const opening = await page.locator('.scene-line button').innerText();
  const question = 'Can you show me where your ankle hurts?';
  const answer = await ask(page, question);
  await button(page, 'Open notes').click();
  await expect(chart(page)).toHaveValue('');
  await chart(page).fill('Lena-only chart entry.');
  await expect(page.getByRole('region', { name: 'AI notes' })).toContainText(/My rounds.*rounds-model/);
  expect(calls).toHaveLength(0);
  await button(page, 'Draft from discussion').click();
  await expect(page.getByLabel('Review draft')).toHaveValue('Ankle history reviewed.');
  expect(calls).toHaveLength(1);
  const [call] = calls;
  expect(call.url()).toBe('https://api.groq.com/openai/v1/chat/completions');
  expect(call.headers().authorization).toBe('Bearer ' + key);
  expect(call.postDataJSON().model).toBe('rounds-model');
  expect(JSON.parse(call.postDataJSON().messages[1].content)).toEqual([
    { source: 1, speaker: 'patient', text: opening },
    { source: 2, speaker: 'student', text: question },
    { source: 3, speaker: 'patient', text: answer },
  ]);
  for (const value of [previousQuestion, previousReply, 'Nora-only', 'Lena-only', key, otherKey]) {
    expect(call.postData()).not.toContain(value);
  }
  await button(page, 'Close notes').click();
  const exported = await exportedChart(page);
  expect(JSON.parse(exported).notes).toBe('Lena-only chart entry.');
  await button(page, 'Prescribe').click();
  await finishConsultation(page);
  await page.getByLabel('Student name or demo ID').fill('AI notes student');
  const submitted = page.waitForResponse(res => res.url().endsWith('/submission') && res.ok());
  await button(page, 'Submit for teacher review').click();
  const submission = (await submitted).request();
  expect(submission.postDataJSON().notes).toBe('Lena-only chart entry.');
  for (const value of [key, otherKey, 'rounds-model', 'spare-model', 'Ankle history reviewed.']) {
    expect(exported + submission.postData()).not.toContain(value);
  }
  await button(page, 'Open settings').click();
  await button(page, 'Edit My rounds').click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Remove connection').click();
  await page.reload();
  await expect(row('My rounds')).toHaveCount(0);
  await expect(row('Spare')).toBeVisible();
  await expect(row('Built-in Ollama')).toContainText('Default');
  expect(calls).toHaveLength(1);
  expect(traffic.filter(item => item.includes(key) || item.includes(otherKey))).toEqual([]);
});

test('local draft failure, retry, discard and edited approval preserve manual notes in the chart and report', async ({ page }) => {
  const calls: Request[] = [];
  await page.route(localNotes, route => {
    calls.push(route.request());
    if (calls.length === 1) return route.fulfill({ status: 503, json: { error: 'Test provider offline' } });
    return route.fulfill({ json: { points: [{ text: generated, sources: [3] }] } });
  });
  await enter(page, 'engine=local&patient=wrist-fall');
  await startConsultation(page);
  const question = 'What were you doing just before you put your hand out?';
  const answer = await ask(page, question);
  await button(page, 'Open notes').click();
  await chart(page).fill(manual);
  const notes = page.getByRole('dialog', { name: 'Notes' });
  await expect(notes).toContainText(/ollama/i);
  const draft = button(page, 'Draft from discussion');
  expect(calls).toHaveLength(0);
  await draft.click();
  await expect(notes.getByRole('alert')).toBeVisible();
  await expect(chart(page)).toHaveValue(manual);
  await chart(page).fill(manual + ' Rechecked.');
  await draft.click();
  const editor = notes.getByLabel('Review draft');
  await expect(editor).toHaveValue(generated);
  await expect(chart(page)).toHaveValue(manual + ' Rechecked.');
  await notes.getByText('Transcript sources', { exact: true }).click();
  const source = notes.getByRole('listitem').filter({ hasText: generated });
  await expect(source).toContainText('Patient');
  await expect(source.getByText(answer, { exact: true })).toBeVisible();
  await button(page, 'Discard draft').click();
  await expect(editor).toHaveCount(0);
  await expect(chart(page)).toHaveValue(manual + ' Rechecked.');
  await draft.click();
  await editor.fill(edited);
  await button(page, 'Add to notes').click();
  const approved = await chart(page).inputValue();
  expect(approved.trim().split(/\n+/)).toEqual([manual + ' Rechecked.', edited]);
  await page.reload();
  await expect(chart(page)).toHaveValue(approved);
  await button(page, 'Close notes').click();
  const session = JSON.parse(await exportedChart(page));
  expect(session.notes).toBe(approved);
  expect(JSON.stringify(session)).not.toContain(generated);
  await button(page, 'Prescribe').click();
  const evaluation = page.waitForRequest(req => req.url().endsWith('/evaluation'));
  await finishConsultation(page);
  expect((await evaluation).postDataJSON().notes).toBe(approved);
  await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible();
  expect(calls).toHaveLength(3);
  expect(calls[0].postData()).toContain(question);
  expect(calls[0].postData()).not.toContain(manual);
});

test('AI notes moves focus within the drawer and lets manual chart typing continue', async ({ page }) => {
  const firstResponse = Promise.withResolvers<void>();
  let drafts = 0;
  await page.route(localNotes, async route => {
    if (++drafts === 1) await firstResponse.promise;
    await route.fulfill({ json: { points: [{ text: generated, sources: [1] }] } });
  });
  await enter(page, 'engine=local&patient=wrist-fall');
  await startConsultation(page);
  await button(page, 'Open notes').click();
  const generate = button(page, 'Draft from discussion');
  await generate.press('Enter');
  await expect(generate).toBeFocused();
  await chart(page).fill(manual);
  firstResponse.resolve();
  const editor = page.getByLabel('Review draft');
  await expect(editor).toHaveValue(generated);
  await expect(chart(page)).toBeFocused();
  await button(page, 'Discard draft').press('Enter');
  const heading = page.getByRole('heading', { name: 'AI notes' });
  await expect(heading).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(generate).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editor).toBeFocused();
  await button(page, 'Add to notes').press('Enter');
  await expect(heading).toBeFocused();
  await expect(chart(page)).toHaveValue(`${manual}\n\n${generated}`);
  await button(page, 'Change connection').press('Enter');
  await expect(page.getByRole('tab', { name: 'Settings' })).toBeFocused();
});

test('a cut-off reply stays out of the provider request and the practice exercise checks the approved chart', async ({ page }) => {
  // Complete the greeting, then let the student interrupt the next reply mid-playback.
  await page.addInitScript(() => {
    Object.assign(window, { Audio: class {
      src = '';
      onplaying?: () => void;
      onended?: () => void;
      async play() { this.onplaying?.(); if (this.src.endsWith('/0')) this.onended?.(); }
      pause() {} removeAttribute() {} load() {}
    } });
  });
  await page.route(localNotes, route => route.fulfill({ json: { points: [{ text: 'Asked about the fall.', sources: [2] }] } }));
  await enter(page, 'engine=live&input=text&patient=wrist-fall');
  await startConsultation(page);
  await expect(button(page, 'Hello.')).toBeVisible();
  const question = 'What were you doing just before you put your hand out?';
  const input = page.getByRole('textbox', { name: 'Your question to the patient' });
  await input.fill(question);
  const response = page.waitForResponse(res => res.url().endsWith('/answer_student') && res.ok());
  await input.press('Enter');
  const { reply } = await (await response).json();
  await expect(button(page, reply.text)).toBeVisible();
  const answered = page.waitForResponse(res => res.url().endsWith('/answer_student') && res.ok());
  await input.fill('Does it hurt now?');
  await input.press('Enter');
  await answered;
  await button(page, 'Open notes').click();
  const generate = page.waitForRequest(localNotes);
  await button(page, 'Draft from discussion').click();
  const payload = (await generate).postData();
  expect(payload).toContain(question);
  expect(payload).toContain('Hello.');
  expect(payload).not.toContain(reply.text);
  const reviewed = 'Slipped on wet steps and put a hand out to break the fall.';
  await page.getByLabel('Review draft').fill(reviewed);
  await button(page, 'Add to notes').click();
  await button(page, 'Close notes').click();
  await button(page, 'Prescribe').click();
  await finishConsultation(page);
  const practice = page.getByRole('region', { name: 'Next practice' });
  await expect(practice).toContainText('Ask the patient to repeat the answer about mechanism');
  await expect(practice).toContainText(reviewed);
});

test('a replacement key survives an equivalent Base URL edit and clears on a different endpoint', async ({ page }) => {
  const base = 'https://notes.example.test/v1';
  const other = 'https://notes.example.test/other';
  const requests: Request[] = [];
  await page.route('https://notes.example.test/**', route => {
    requests.push(route.request());
    const content = JSON.stringify({ points: [{ text: 'Patient greeted the student.', sources: [1] }] });
    return route.fulfill({ json: { choices: [{ message: { content } }] } });
  });
  await enter(page, 'engine=local&patient=wrist-fall');
  await startConsultation(page);
  await button(page, 'Open settings').click();
  await button(page, 'Add connection').click();
  await page.getByLabel('Profile name').fill('Custom notes');
  await page.getByLabel('Provider', { exact: true }).selectOption('compatible');
  const endpoint = page.getByLabel('Base URL', { exact: true });
  const key = page.getByLabel('API key', { exact: true });
  await endpoint.fill(base);
  await page.getByLabel('Model ID').fill('study-model');
  await key.fill('fake-original');
  await button(page, 'Save connection').click();
  await button(page, 'Use Custom notes as default').click();

  for (const [input, expectedKey] of [[base + '/', 'fake-replacement'], [other, '']]) {
    await button(page, 'Edit Custom notes').click();
    await key.fill('fake-replacement');
    await endpoint.fill(input);
    await expect(key).toHaveValue(expectedKey);
    await button(page, 'Save connection').click();
    await button(page, 'Close settings').click();
    await button(page, 'Open notes').click();
    await button(page, 'Draft from discussion').click();
    await expect(page.getByLabel('Review draft')).toHaveValue('Patient greeted the student.');
    await button(page, 'Close notes').click();
    await button(page, 'Open settings').click();
  }
  expect(requests.map(req => [req.url(), req.headers().authorization])).toEqual([
    [base + '/chat/completions', 'Bearer fake-replacement'],
    [other + '/chat/completions', undefined],
  ]);
});
