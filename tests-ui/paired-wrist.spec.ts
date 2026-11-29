import { expect, test } from '@playwright/test';

test('the demo chooser opens separate wrist patients on the same exam', async ({ page }) => {
  const openings: string[] = [];
  const reactions: string[] = [];
  const sessionIds: string[] = [];
  for (const [name, caseId] of [['Nora Weber', 'wrist-fall'], ['Maya Keller', 'wrist-fall-maya']]) {
    await page.goto('/teacher?engine=local');
    await page.getByRole('button', { name: 'Demo patients' }).click();
    const chooser = page.getByRole('navigation', { name: 'Demo patients' });
    await expect(chooser.getByRole('link').nth(0)).toContainText('Nora Weber');
    await expect(chooser.getByRole('link').nth(1)).toContainText('Maya Keller');
    await chooser.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { name: 'Waiting room' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(name);
    const accepted = page.waitForResponse('**/case-api/api/v1/sessions');
    await page.getByRole('button', { name: 'Accept next patient' }).click();
    const session = await (await accepted).json();
    expect(session.case.id).toBe(caseId);
    expect(session.case.clinical_case_id ?? session.case.id).toBe('wrist-fall');
    expect(session.case.asset.id).toBe('adult-exam');
    expect(session.history).toEqual([]);
    sessionIds.push(session.session_id);
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(page.locator('.scene-line')).toBeVisible();
    openings.push(await page.locator('.scene-line').innerText());

    await page.getByRole('button', { name: 'Examine', exact: true }).click();
    await page.getByRole('button', { name: 'Arms', exact: true }).click();
    const examined = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/exams'));
    await page.getByRole('button', { name: 'Palpate the right wrist' }).click();
    const exam = await (await examined).json();
    expect(exam).toMatchObject({ finding: 'Focal tenderness to palpation', side: 'right', reply: { pain_score: 7 } });
    const reaction = page.locator('.exam-reply:visible');
    await expect(reaction).toContainText(exam.reply.text);
    const body = page.getByRole('group', { name: `3D full body view of ${name}` });
    await expect(body).toHaveAccessibleDescription(caseId === 'wrist-fall' ? /wince/ : /distressed/);
    reactions.push(await reaction.innerText());
    await page.getByRole('button', { name: 'Prescribe', exact: true }).click();
    const chart = page.getByRole('region', { name: 'Patient chart' });
    await expect(chart).toContainText(name);
    await page.getByRole('tab', { name: 'Follow-up' }).click();
    await expect(chart.getByRole('option', { name: 'Fracture clinic' })).toHaveCount(1);
  }
  expect(new Set(openings).size).toBe(2);
  expect(new Set(reactions).size).toBe(2);
  expect(new Set(sessionIds).size).toBe(2);
});
