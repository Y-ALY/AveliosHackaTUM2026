import { expect, test } from '@playwright/test';
import { voiceBrowser } from './helpers/voiceBrowser';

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
        return { ...useMock(), mode: "voice", microphoneReady: true, pushToTalk: true, holdToTalk };
      }
    `,
  }));
  await page.goto('/?engine=live');
  await page.getByRole('button', { name: 'Begin consultation' }).click();
  await expect(page.getByRole('button', { name: 'Hold to talk' })).toBeVisible();
  const holds = await page.evaluateHandle(() => {
    const calls: boolean[] = [];
    window.addEventListener('test-hold', event => calls.push((event as CustomEvent<boolean>).detail));
    return calls;
  });
  await page.keyboard.press('Space');
  expect(await holds.jsonValue()).toEqual([true, false]);

  for (const name of ['Plan', 'Debrief']) {
    const phase = page.getByRole('button', { name, exact: true });
    await phase.click();
    await phase.evaluate(button => (button as HTMLElement).blur());
    await page.keyboard.press('Space');
    expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(1);
  }

  await page.getByRole('button', { name: 'Talk', exact: true }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Notes' });
  await expect(drawer).toBeVisible();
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
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(2);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Settings' }).evaluate(tab => (tab as HTMLElement).blur());
  await page.keyboard.press('Space');
  expect(await holds.evaluate(calls => calls.filter(Boolean).length)).toBe(2);
});
