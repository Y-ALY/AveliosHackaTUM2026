import { expect, test } from '@playwright/test';

test('Space talks on the visible station and activates focused controls normally', async ({ page }) => {
  // Exercise the UI's PatientVoice contract without a microphone or a hosted session.
  await page.route('**/src/voice/useRealtimePatient.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      import { useRealtimePatient as useMock } from '/src/voice/mockPatient.ts';
      const holdToTalk = held => window.dispatchEvent(new CustomEvent('test-hold', { detail: held }));
      export function useRealtimePatient() {
        return { ...useMock(), pushToTalk: true, holdToTalk };
      }
    `,
  }));
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.getByRole('button', { name: 'Hold to talk' })).toBeVisible();
  const holds = await page.evaluateHandle(() => {
    const calls: boolean[] = [];
    window.addEventListener('test-hold', event => calls.push((event as CustomEvent<boolean>).detail));
    return calls;
  });
  await page.keyboard.press('Space');
  expect(await holds.jsonValue()).toEqual([true, false]);

  for (const name of [/03.*Plan/, /04.*Debrief/]) {
    const phase = page.getByRole('button', { name });
    await phase.click();
    await phase.evaluate(button => (button as HTMLElement).blur());
    await page.keyboard.press('Space');
    expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(1);
  }

  await page.getByRole('button', { name: /01.*Interview/ }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = page.getByRole('textbox', { name: 'Clinical notes', exact: true });
  await notes.press('Space');
  await expect(notes).toHaveValue(' ');
  await page.keyboard.press('Escape');
  const exam = page.getByRole('button', { name: /02.*Exam/ });
  await exam.press('Space');
  await expect(exam).toHaveAttribute('aria-current', 'step');
  await page.locator('.ptt-button:visible').press('Space');
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(2);
});
