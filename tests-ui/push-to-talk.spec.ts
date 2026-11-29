import { expect, test } from '@playwright/test';
import { voiceBrowser } from './helpers/voiceBrowser';
import { startConsultation } from './helpers/studentFlow';

test.use(voiceBrowser);

test('Space talks on the visible station and activates focused controls normally', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  // Exercise the UI's PatientVoice contract without a microphone or a hosted session.
  await page.route('**/src/voice/useRealtimePatient.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      import { useRealtimePatient as useMock } from '/src/voice/mockPatient.ts';
      const holdToTalk = held => window.dispatchEvent(new CustomEvent('test-hold', { detail: held }));
      export function useRealtimePatient() {
        const mock = useMock();
        return { ...mock, patientSessionId: mock.status === 'live' ? 'push-to-talk' : undefined,
          mode: "voice", microphoneReady: true, pushToTalk: true, holdToTalk };
      }
    `,
  }));
  await page.route('**/api/voice/push-to-talk/case', route => route.fulfill({ json: {
    session_id: 'push-to-talk', case: { id: 'wrist-fall', patient_name: 'Nora Weber', asset: { id: 'adult-exam', version: 1 } },
    opening: { text: 'Hello.' }, history: [],
  } }));
  await page.goto('/student?engine=live&patient=wrist-fall');
  await startConsultation(page);
  await expect(page.getByRole('button', { name: 'Hold to talk' })).toBeVisible();
  const holds = await page.evaluateHandle(() => {
    const calls: boolean[] = [];
    window.addEventListener('test-hold', event => calls.push((event as CustomEvent<boolean>).detail));
    return calls;
  });
  await page.keyboard.press('Space');
  expect(await holds.jsonValue()).toEqual([true, false]);

  const prescribe = page.getByRole('button', { name: 'Prescribe', exact: true });
  await prescribe.click();
  await prescribe.evaluate(button => button.blur());
  await page.keyboard.press('Space');
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(2);

  await page.getByRole('button', { name: 'Finish consultation', exact: true }).click();
  const finish = page.getByRole('dialog', { name: 'Finish consultation?' });
  await expect(finish.getByRole('button', { name: 'Resume consultation' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(finish).toBeHidden();
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(2);

  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  await page.getByRole('button', { name: 'Open notes', exact: true }).click();
  await expect.poll(() => page.getByRole('button', { name: 'Hold to talk' }).evaluate(talk => {
    const card = talk.closest('.scene-card')!.getBoundingClientRect();
    const drawer = document.querySelector('.scene-drawer[open]')!.getBoundingClientRect();
    return talk.getBoundingClientRect().right <= card.right && card.right <= drawer.left + 1;
  })).toBe(true);
  const notes = page.getByRole('textbox', { name: 'Clinical notes', exact: true });
  await notes.press('Space');
  await expect(notes).toHaveValue(' ');
  await page.keyboard.press('Escape');
  const exam = page.getByRole('button', { name: 'Examine', exact: true });
  await exam.press('Space');
  await expect(exam).toHaveAttribute('aria-current', 'step');
  await page.locator('.ptt-button:visible').press('Space');
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(3);

  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Settings' }).evaluate(tab => (tab as HTMLElement).blur());
  await page.keyboard.press('Space');
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(3);
});
