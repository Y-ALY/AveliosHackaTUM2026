import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { startConsultation } from './helpers/studentFlow';
import type { TranscriptRef } from '../src/encounter/evaluation';
import type { ReviewSubmission } from '../src/teaching/reviewDocument';

async function openTeacherMode(page: Page) {
  await page.goto('/?role=teacher&engine=local');
}

async function selectText(line: Locator, excerpt: string) {
  await line.evaluate((element, excerpt) => {
    const start = element.textContent!.indexOf(excerpt);
    if (start === -1) throw new Error(`Text is missing: ${excerpt}`);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const limit = offset + node.textContent!.length;
      if (start >= offset && start < limit) range.setStart(node, start - offset);
      if (start + excerpt.length > offset && start + excerpt.length <= limit) {
        range.setEnd(node, start + excerpt.length - offset);
        break;
      }
      offset = limit;
    }
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, excerpt);
}

async function submitConsultation(page: Page, student: string, questions = ['How did you hurt it?', 'Is it broken?'], exams: string[] = [], transcript_refs?: TranscriptRef[]) {
  const api = (path: string, body: unknown) => page.request.post(`/case-api/api/v1${path}`, { data: body });
  const encounter = await (await api('/sessions', { case_id: 'wrist-fall' })).json();
  const path = `/sessions/${encounter.session_id}`;
  for (const text of questions) await api(`${path}/utterances`, { text });
  for (const option_id of exams) await api(`${path}/exams`, { asset: encounter.case.asset, action: 'regional', option_id });
  const submitted = await api(`${path}/submission`, { student, notes: 'Fell on steps.', plan: 'management: Rest.', diagnosis: 'Sprain', transcript_refs });
  expect(submitted.status()).toBe(201);
  return encounter.session_id as string;
}

async function openTeacherReview(page: Page, student: string) {
  await openTeacherMode(page);
  const list = page.getByRole('region', { name: 'Submitted consultations' });
  await list.getByRole('combobox', { name: 'Student' }).selectOption({ label: student });
  return list;
}

test('opening an ungraded review prepares one draft while the teacher can still write', async ({ page }) => {
  const student = 'Draft timing ' + Date.now();
  const id = await submitConsultation(page, student);
  const pending = Promise.withResolvers<void>();
  let requests = 0;
  await page.route(`**/submissions/${id}/evaluation`, async route => {
    requests++;
    await pending.promise;
    const grade = { score: 3, rationale: 'The encounter contains some evidence.' };
    await route.fulfill({ json: {
      cues_analysis: [], rubric_draft: { history_taking: grade, communication_and_empathy: grade, examination: grade, clinical_reasoning: grade },
      teacher_feedback_draft: { what_went_well: ['You asked about the injury.'], what_to_improve: ['Clarify the timing.'] },
    } });
  });
  const list = await openTeacherReview(page, student);
  await list.getByRole('button', { name: /Open review/ }).click();
  await expect.poll(() => requests).toBe(1);
  const comments = page.getByRole('textbox', { name: 'What went well' });
  await page.getByRole('button', { name: 'Generate AI Draft' }).click();
  await comments.fill('My observation while reading the transcript.');
  pending.resolve();
  await expect(page.getByRole('button', { name: 'Replace with AI draft' })).toBeVisible();
  await expect(comments).toHaveValue('My observation while reading the transcript.');
  expect(requests).toBe(1);
});

test('submitted consultations of every length sort by any column, not only by name', async ({ page }) => {
  const tag = `Sort${Date.now()}`;
  await page.goto('/?role=student&engine=local');
  // Saved in an order that matches neither the names, the dates reversed, nor the lengths.
  await submitConsultation(page, `Ann ${tag}`, ['Is it broken?']);
  await submitConsultation(page, `Zed ${tag}`, ['Hello, what brings you in today?', 'How did it happen?', 'When did it happen?',
    'Where exactly does it hurt?', 'Does the pain spread anywhere?', 'What makes it worse?', 'Has anything helped?',
    'Any swelling?', 'Any numbness or tingling?', 'Which hand do you write with?', 'What do you do for work?', 'Any allergies?']);
  await submitConsultation(page, `Moe ${tag}`, ['What happened?', 'When was this?', 'Where does it hurt?', 'Any allergies?', 'What worries you?']);
  await openTeacherMode(page);
  const list = page.getByRole('region', { name: 'Submitted consultations' });
  await list.getByRole('searchbox', { name: 'Search' }).fill(tag);
  const students = () => list.locator('tbody th').allTextContents();
  const first = (name: string) => `${name} ${tag}`;

  await expect.poll(students).toEqual([first('Moe'), first('Zed'), first('Ann')]);
  await expect(list.getByRole('columnheader', { name: /Submitted/ })).toHaveAttribute('aria-sort', 'descending');
  await expect(list.getByRole('row', { name: new RegExp(first('Zed')) })).toContainText('Long · 12 questions');
  await expect(list.getByRole('row', { name: new RegExp(first('Moe')) })).toContainText('Medium · 5 questions');
  await expect(list.getByRole('row', { name: new RegExp(first('Ann')) })).toContainText('Short · 1 question');

  await list.getByRole('button', { name: /Consultation length/ }).click();
  await expect.poll(students).toEqual([first('Zed'), first('Moe'), first('Ann')]);
  await list.getByRole('button', { name: /Consultation length/ }).click();
  await expect.poll(students).toEqual([first('Ann'), first('Moe'), first('Zed')]);
  await list.getByRole('button', { name: /^Student/ }).click();
  await expect.poll(students).toEqual([first('Ann'), first('Moe'), first('Zed')]);
  await list.getByRole('button', { name: /^Student/ }).click();
  await expect.poll(students).toEqual([first('Zed'), first('Moe'), first('Ann')]);
  await list.getByRole('button', { name: /Submitted/ }).click();
  await expect.poll(students).toEqual([first('Moe'), first('Zed'), first('Ann')]);

  await list.getByRole('button', { name: `Open review of ${first('Zed')}, Nora Weber` }).click();
  const review = page.getByRole('region', { name: new RegExp(first('Zed')) });
  await expect(review.locator('.review-line')).toHaveCount(25);
  await expect(review.locator('.review-doc').getByRole('img')).toHaveCount(0);
});

test('a teacher reviews a consultation as a document with annotations, suggested wording and written critique that persist', async ({ page }) => {
  const student = `Review Student ${Date.now()}`;
  await page.goto('/?role=student&engine=local');
  await submitConsultation(page, student, undefined, ['palpate-right-wrist']);
  const list = await openTeacherReview(page, student);
  await list.getByRole('button', { name: 'Open review' }).click();
  await page.locator('html').evaluate(element => { element.dataset.theme = 'dark'; });

  const review = page.getByRole('region', { name: new RegExp(student) });
  await expect(review.getByRole('heading', { name: 'Consultation review' })).toBeFocused();
  await expect(review.getByText('Case checklist (1 of 4 captured):')).toBeVisible();
  await expect(review.getByRole('heading', { name: '1. Transcript', exact: true })).toBeVisible();
  // The document carries no 3D model or drawing board.
  await expect(review.getByRole('complementary', { name: 'Patient and case key' })).toBeVisible();
  // The transcript says what can be annotated, and examinations cannot be selected.
  await expect(review.getByRole('list', { name: 'What can be annotated' })).toContainText('Exams and companion statements support the review.');
  const exam = review.locator('.review-exam');
  await expect(exam).toContainText('Examination');
  await expect(exam).toHaveCSS('user-select', 'none');
  await expect(exam.locator('[data-transcript-text]')).toHaveCount(0);
  for (const bubble of await review.locator('.review-line').all()) {
    const contrast = await bubble.evaluate(element => {
      const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).reduce((total, channel, index) => {
        const value = Number(channel) / 255;
        return total + [0.2126, 0.7152, 0.0722][index] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      }, 0);
      const background = luminance(getComputedStyle(element).backgroundColor);
      return Math.min(...[element, element.querySelector('.speaker')!].map(node => {
        const text = luminance(getComputedStyle(node).color);
        return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
      }));
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }

  const first = review.locator('.review-exchange').first();
  await first.getByRole('button', { name: '✓ Good' }).click();
  const tools = review.getByRole('group', { name: 'Transcript tools' });
  const line = first.locator('[data-transcript-text][data-speaker="student"]');
  const editor = review.locator('.review-inline-note');
  await selectText(line, 'How did you');
  await expect(editor.locator('blockquote')).toHaveText('How did you');
  const said = editor.getByRole('textbox', { name: 'What they could have said instead' });
  await expect(said).toHaveAttribute('placeholder', 'Type here…');
  await said.fill('Can you walk me through what happened?');
  const comment = editor.getByRole('textbox', { name: 'Comment', exact: true });
  await expect(comment).toHaveCSS('resize', 'none');
  const singleLine = (await comment.boundingBox())!.height;
  await comment.fill('One line.\nAnother line.\nA third line.');
  await expect.poll(async () => (await comment.boundingBox())!.height).toBeGreaterThan(singleLine + 40);
  await review.getByRole('heading', { name: '1. Transcript', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(first.getByRole('button', { name: 'Comment on: How did you', exact: true })).toContainText('Could have said: Can you walk me through');

  await tools.getByRole('button', { name: 'Highlight', exact: true }).click();
  await selectText(line, 'hurt');
  await expect(line.locator('[data-highlight="true"]')).toHaveText('hurt');
  await tools.getByRole('button', { name: 'Strikethrough', exact: true }).click();
  await selectText(line, 'it?');
  await expect(line.locator('[data-strike="true"]')).toHaveText('it?');
  // A bare strikethrough has no margin card: open it from the struck words.
  await line.locator('[data-strike="true"]').click();
  await editor.getByRole('textbox', { name: 'What they could have said instead' }).fill('your wrist?');
  await expect(line.locator('[data-strike="true"]')).toHaveAttribute('data-insert', ' your wrist?');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expect(editor).toHaveCount(0);

  const second = review.locator('.review-exchange').nth(1);
  await page.route('**/api/teaching/suggestion', async route => {
    const body = route.request().postDataJSON();
    expect(body.quote).toBe('Is it broken?');
    expect(body.speaker).toBe('student');
    expect(body.student_line).toBe('Is it broken?');
    await route.fulfill({ json: { text: 'Can you tell me what made you worried it might be broken?' } });
  });
  await second.getByRole('button', { name: 'Comment on line', exact: true }).click();
  await editor.getByRole('button', { name: 'Suggest wording with AI' }).click();
  await expect(editor.getByText('AI suggestion')).toBeVisible();
  await editor.getByRole('button', { name: 'Use suggestion' }).click();
  await expect(editor.getByRole('textbox', { name: 'What they could have said instead' })).toHaveValue(/what made you worried/);

  const wentWell = review.getByLabel('What went well');
  await expect(wentWell).toHaveAttribute('placeholder', 'Type here…');
  await expect(wentWell).toHaveCSS('resize', 'none');
  const empty = (await wentWell.boundingBox())!.height;
  await wentWell.fill('Clear, open first question.');
  await review.getByLabel('What to improve').fill('Ask about timing and function.\nCheck what she needs for work.\nClose with a summary.');
  await expect.poll(async () => (await review.getByLabel('What to improve').boundingBox())!.height).toBeGreaterThan(empty);
  await review.getByLabel('Further thoughts').fill('Good rapport overall.');

  const rubric = review.getByRole('region', { name: '3. Grade' });
  await rubric.getByRole('group', { name: 'History taking' }).getByRole('radio', { name: '2 Weak' }).check();
  await rubric.getByRole('group', { name: 'Communication and empathy' }).getByRole('radio', { name: '4 Good' }).check();
  await rubric.getByRole('group', { name: 'Examination' }).getByRole('radio', { name: '1 Poor' }).check();
  await rubric.getByRole('group', { name: 'Clinical reasoning' }).getByRole('radio', { name: '3 Adequate' }).check();
  // The overall grade follows from the points; the teacher cannot pick a grade that contradicts them.
  await expect(rubric.locator('.review-overall')).toHaveText('Overall grade: Borderline, 10/20 points');
  await expect(rubric.getByRole('radio', { name: 'Borderline' })).toHaveCount(0);
  await rubric.getByRole('group', { name: 'Clinical reasoning' }).getByRole('radio', { name: '5 Excellent' }).check();
  await expect(rubric.locator('.review-overall')).toHaveText('Overall grade: Pass, 12/20 points');
  await expect(rubric.getByRole('list', { name: 'Grade bands' }).locator('[aria-current="true"]')).toHaveText('Pass 12–14');
  await expect(review.getByRole('button', { name: 'Grade: Pass ↓' })).toBeVisible();
  // Every change shows Saving… until the server confirms it, so Saved means the grade and critique are stored.
  await expect(review.locator('.review-status')).toHaveText(/^Saved \d/);

  await page.reload();
  const again = await openTeacherReview(page, student);
  await expect(again.locator('.review-badge')).toHaveText('Reviewed');
  await expect(again.locator('.progress-grade')).toHaveText('Pass');
  await expect(again.getByText('12/20 points')).toBeVisible();
  await again.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByLabel('What went well')).toHaveValue('Clear, open first question.');
  await expect(page.getByLabel('What to improve')).toHaveValue(/Close with a summary/);
  await expect(page.getByLabel('Further thoughts')).toHaveValue('Good rapport overall.');
  await expect(page.locator('.review-overall')).toHaveText('Overall grade: Pass, 12/20 points');
  await expect(page.getByRole('group', { name: 'Examination' }).getByRole('radio', { name: '1 Poor' })).toBeChecked();
  await expect(page.locator('.review-exchange--good')).toHaveCount(1);
  await expect(editor).toHaveCount(0);
  await expect(line.locator('[data-highlight="true"]')).toHaveText('hurt');
  await expect(line.locator('[data-strike="true"]')).toHaveAttribute('data-insert', ' your wrist?');
  await first.getByRole('button', { name: 'Comment on: How did you', exact: true }).click();
  await expect(editor.locator('blockquote')).toHaveText('How did you');
  await expect(editor.getByRole('textbox', { name: 'What they could have said instead' })).toHaveValue('Can you walk me through what happened?');
  await expect(editor.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue(/A third line/);
  await second.getByRole('button', { name: 'Comment on: Is it broken?', exact: true }).click();
  await expect(editor.getByRole('textbox', { name: 'What they could have said instead' })).toHaveValue(/what made you worried/);
});

test('a teacher downloads the review as a PDF and sends it to the student, who reads and downloads it', async ({ page }) => {
  const student = `Send Student ${Date.now()}`;
  await page.goto('/?role=student&engine=local');
  const sessionId = await submitConsultation(page, student, undefined, [], [
    { sequence: 1, speaker: 'student' }, { sequence: 2, speaker: 'student' }, { sequence: 2, speaker: 'patient' },
  ]);

  // Before the teacher sends it, the student's link explains that the review is not ready.
  await page.goto(`/?engine=local&review=${sessionId}`);
  await expect(page.getByRole('alert')).toHaveText('Your teacher has not sent this review yet.');
  expect(new URL(page.url()).pathname).toBe(`/student/reviews/${sessionId}`);

  await page.goto('/?role=student&engine=local');
  const list = await openTeacherReview(page, student);
  await list.getByRole('button', { name: 'Open review' }).click();
  const review = page.getByRole('region', { name: new RegExp(student) });
  const summary = review.getByRole('region', { name: 'Summary', exact: true });
  await expect(summary).toContainText('Case checklist (0 of 4 captured):');
  await expect(summary).toContainText('Delivery unconfirmed: Mechanism.');
  const rubric = review.getByRole('region', { name: '3. Grade' });
  for (const [criterion, score] of [['History taking', '4 Good'], ['Communication and empathy', '4 Good'], ['Examination', '3 Adequate'], ['Clinical reasoning', '4 Good']]) {
    await rubric.getByRole('group', { name: criterion }).getByRole('radio', { name: score }).check();
  }
  await review.getByLabel('What went well').fill('Clear opening question.');
  await review.getByLabel('What to improve').fill('Ask how the injury affects work.');
  const second = review.locator('.review-exchange').nth(1);
  await second.getByRole('button', { name: 'Comment on line', exact: true }).click();
  await review.locator('.review-inline-note').getByRole('textbox', { name: 'What they could have said instead' }).fill('What worries you most about it?');
  await review.getByRole('heading', { name: '1. Transcript', exact: true }).click();
  await expect(review.locator('.review-status')).toHaveText(/^Saved \d/);

  const download = page.waitForEvent('download');
  await review.getByRole('button', { name: 'Download PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^consultation-review-send-student-\d+-\d{4}-\d{2}-\d{2}\.pdf$/);
  const pdf = (await readFile(await file.path())).toString('latin1');
  expect(pdf.startsWith('%PDF-')).toBe(true);
  for (const text of ['Consultation review', student, 'Overall grade:', 'Good, 15/20 points', 'Clear opening question.', 'What worries you most about it?', 'Delivery unconfirmed:', '(Mechanism.) Tj']) {
    expect(pdf).toContain(text);
  }

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await review.getByRole('button', { name: 'Send to student' }).click();
  await expect(review.locator('.review-status')).toHaveText(`Sent to ${student}. Link copied.`);
  await expect(review.getByRole('button', { name: 'Sent ✓ Copy student link' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`/student/reviews/${sessionId}`);
  await review.getByRole('button', { name: '← All submissions' }).click();
  await expect(list.locator('.review-badge')).toHaveText('Sent to student');

  // On another device the student opens it with the review code they were given when they submitted.
  const again = await page.request.post(`/case-api/api/v1/sessions/${sessionId}/submission`,
    { data: { student, notes: 'Fell on steps.', plan: 'management: Rest.', diagnosis: 'Sprain' } });
  const { review_code: code } = await again.json();
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'My reviews' }).click();
  await page.getByLabel('Open with a review code').fill('ZZZZ-ZZZZ');
  await page.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByRole('alert')).toHaveText('No consultation has this review code. Check the code and try again.');
  await page.getByLabel('Open with a review code').fill(code.toLowerCase());
  await page.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByRole('region', { name: 'Teacher review of Wrist pain after a fall' }).getByText('Clear opening question.')).toBeVisible();

  // The student finds it under My reviews (this browser submitted the consultation) and reads it.
  await page.evaluate(([id, name]) => localStorage.setItem('avelios.submittedConsultations',
    JSON.stringify([{ id, student: name, submitted_at: new Date().toISOString() }])), [sessionId, student]);
  await page.goto('/?role=student&engine=local');
  await page.getByRole('button', { name: 'My reviews' }).click();
  await page.getByRole('link', { name: /Wrist pain after a fall.*Review ready · Good, 15\/20/ }).click();
  const copy = page.getByRole('region', { name: 'Teacher review of Wrist pain after a fall' });
  await expect(copy.getByRole('region', { name: 'Summary', exact: true })).toContainText('Delivery unconfirmed: Mechanism.');
  await expect(copy.getByText('Good', { exact: true })).toBeVisible();
  await expect(copy.getByText('Clear opening question.')).toBeVisible();
  await expect(copy.getByText('What worries you most about it?')).toBeVisible();
  await expect(copy.getByRole('textbox')).toHaveCount(0);
  await expect(copy.getByRole('radio')).toHaveCount(0);
  const studentDownload = page.waitForEvent('download');
  await copy.getByRole('button', { name: 'Download PDF' }).click();
  expect((await studentDownload).suggestedFilename()).toMatch(/^consultation-review-send-student-/);
});

test('teacher checklist distinguishes unconfirmed delivery from facts left unassessed at withdrawal', async ({ page }) => {
  const student = `Early withdrawal ${Date.now()}`;
  const id = await submitConsultation(page, student, ['How did you hurt it?'], [],
    [{ sequence: 1, speaker: 'student' }]);
  await page.route('**/teaching/submissions', async route => {
    const response = await route.fetch();
    const submissions: ReviewSubmission[] = await response.json();
    await route.fulfill({ response, json: submissions.map(submission => submission.session.session_id === id
      ? { ...submission, session: { ...submission.session, withdrawal: { sequence: 1, closing_line: 'I am ending the consultation.' } } }
      : submission) });
  });
  const list = await openTeacherReview(page, student);
  await list.getByRole('button', { name: 'Open review' }).click();
  const summary = page.getByRole('region', { name: 'Summary', exact: true });
  await expect(summary).toContainText('Delivery unconfirmed: Mechanism.');
  await expect(summary).toContainText('Not assessed: Timing, Location, Function.');
  await expect(summary).toContainText('The patient ended the consultation:');
  await expect(summary).not.toContainText('Missed:');
});

test('a recorded communication deduction lowers the grade until the teacher dismisses it', async ({ page }) => {
  const student = `Penalty Student ${Date.now()}`;
  await page.goto('/?role=student&engine=local');
  await submitConsultation(page, student, ['How did you hurt it?', "You're stupid.", 'Sorry, I should not have said that. When did it happen?']);
  const list = await openTeacherReview(page, student);
  await list.getByRole('button', { name: 'Open review' }).click();
  const review = page.getByRole('region', { name: new RegExp(student) });
  await expect(review.locator('.review-abstract p', { hasText: 'Communication deductions:' })).toContainText('1 point off the grade');
  const incident = review.locator('.review-incident');
  await expect(incident).toContainText('the student insulted the patient');
  await expect(incident).toContainText("You're stupid");

  const rubric = review.getByRole('region', { name: '3. Grade' });
  for (const [criterion, score] of [['History taking', '5 Excellent'], ['Communication and empathy', '4 Good'], ['Examination', '4 Good'], ['Clinical reasoning', '5 Excellent']]) {
    await rubric.getByRole('group', { name: criterion }).getByRole('radio', { name: score }).check();
  }
  // 18 rubric points would be Excellent; the deduction makes it 17, Good.
  await expect(rubric.getByRole('row', { name: /Communication deductions/ })).toContainText('−1');
  await expect(rubric.locator('.review-overall')).toHaveText('Overall grade: Good, 17/20 points');

  await incident.getByRole('button', { name: 'Dismiss deduction' }).click();
  await expect(incident).toContainText('Dismissed, no points deducted.');
  await expect(rubric.locator('.review-overall')).toHaveText('Overall grade: Excellent, 18/20 points');
  await expect(review.locator('.review-status')).toHaveText(/^Saved \d/);
  await review.getByRole('button', { name: '← All submissions' }).click();
  await expect(list.locator('.progress-grade')).toHaveText('Excellent');
});

async function expectCenteredZoom(viewer: Locator) {
  await expect(viewer).toHaveAttribute('aria-busy', 'false');
  const canvas = viewer.locator('canvas');
  const before = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  await canvas.dispatchEvent('wheel', { deltaY: -160, clientX: box.x + box.width * 0.3, clientY: box.y + box.height * 0.3 });
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  await canvas.dispatchEvent('wheel', { deltaY: 160, clientX: box.x + box.width * 0.7, clientY: box.y + box.height * 0.7 });
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
}

test('wheel zoom stays centered in teacher and student views', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?role=student&engine=local');
  await openTeacherMode(page);
  await page.getByRole('button', { name: 'Patient case builder' }).click();
  await expectCenteredZoom(page.getByRole('group', { name: '3D full body view of the draft patient' }));
  await page.goto('/?role=student&engine=local&patient=wrist-fall');
  await startConsultation(page);
  await page.getByRole('button', { name: 'Examine', exact: true }).click();
  await expectCenteredZoom(page.getByRole('group', { name: '3D full body view of Nora Weber' }));
});

test('teacher mode has its own light and dark switch, shared with student mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?role=student&engine=local');
  await page.evaluate(() => localStorage.removeItem('avelios.theme'));
  await page.reload();
  await openTeacherMode(page);
  const bar = page.locator('.teacher-bar');
  const toggle = bar.getByRole('button', { name: 'Switch to dark mode' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(bar.getByRole('button', { name: 'Switch to light mode' })).toBeVisible();
  const background = await page.locator('.teacher').evaluate(element => getComputedStyle(element).backgroundColor);
  expect(background).not.toBe('rgb(241, 233, 220)'); // The light paper background is gone.

  await page.goto('/student?engine=local');
  await expect(page.locator('header.scene-toolbar').getByRole('button', { name: 'Switch to light mode' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openTeacherMode(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('.teacher-bar').getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('the teacher can save and reopen the consultation whiteboard', async ({ page }) => {
  const student = 'Whiteboard Student ' + Date.now();
  await submitConsultation(page, student);
  await page.goto('/?role=teacher&engine=local');
  const dashboard = page.getByRole('region', { name: 'Submitted consultations' });
  await dashboard.getByRole('combobox', { name: 'Student' }).selectOption({ label: student });
  await dashboard.getByRole('button', { name: 'Open review' }).click();
  await page.getByText('Whiteboard', { exact: true }).click();
  const board = page.getByRole('img', { name: 'Drawing area' });
  await board.scrollIntoViewIfNeeded();
  const rect = (await board.boundingBox())!;
  const saved = page.waitForResponse(response => response.url().endsWith('/feedback') && response.request().method() === 'PUT'
    && response.ok() && (response.request().postDataJSON()?.board?.strokes?.length ?? 0) > 0);
  await page.mouse.move(rect.x + rect.width * 0.3, rect.y + rect.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.5, rect.y + rect.height * 0.45, { steps: 8 });
  await page.mouse.up();
  await saved;
  await page.reload();
  await page.getByText('Whiteboard', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Undo stroke' })).toBeEnabled();
});
