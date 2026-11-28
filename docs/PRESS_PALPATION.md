# Press-and-hold palpation

In Examine, a click still chooses a spot. Pressing and holding on the patient palpates it: the student's gloved hand
presses, the skin gives, and the patient reacts to how hard they press. Clinicians palpate lightly first, then with
examination pressure, watching the patient's face, and ease off as soon as the patient shows pain. The simulator
follows that.

## What the student does and sees

- **Hold still for a moment** on the body (170 ms). A drag still turns the patient, and the camera leans in while the
  press lasts.
- **Pressure** comes from the hardware where there is any: a pen, a touch screen that reports pressure, or a Force
  Touch trackpad in Safari (`webkitForce`; a normal click is light, a force click is firm). Otherwise holding still
  presses harder: firm after about 0.9 s and deep after about 2 s. A ring beside the fingertip shows Light, Firm or
  Deep, and the level is announced to screen readers.
- **The hands.** The right index finger presses with its pad, angled about 45° to the skin. On a wrist, forearm,
  upper arm, ankle, shin or thigh the left hand steadies the limb from behind, toward the trunk, each finger curled
  to lie on it. Gloves are nitrile blue with white coat sleeves.
- **The skin** dents under the pad, pales with the pressure, springs back on release and flushes for a moment after a
  firm press.
- **The patient:**
  - A light touch released before firm pressure: on a tender spot the patient is wary ("Mm. Careful there.") and no
    finding is recorded; elsewhere "I can feel you pressing, but that doesn't hurt."
  - Reaching firm pressure records the exam with the case's authored reaction and pain score ("Ow, right there.",
    7/10), as the "Palpate here" button always has.
  - Around a tender spot the patient is sore too, less than at the spot itself: half its pain score with the
    patient's own milder line ("Mm. That's a bit sore.", 4/10 for Nora), recorded as "Milder tenderness around the
    right wrist" rather than the spot's finding. The area is `near_m` in the case's landmark map: 8 cm around Nora's
    snuffbox (the wrist and the base of the thumb, not the fingers or forearm), 6 cm around Lena's lateral ankle and
    9 cm around Sam's lateral shoulder. Pain still localises to the spot, so the student can find the worst of it.
    Light touch and pressing on work there as on the spot.
  - Pressing on after a tender spot's reaction (deep pressure 0.4 s after it, or staying firm for 1.6 s) makes the
    patient pull the limb away and protest ("Ow! Okay, okay, you can stop pressing now."). The press ends, trust
    drops by 5, and the debrief shows "During the exam: Pressed the right wrist too hard". Easing off in time costs
    nothing.

The popover keeps "Palpate here" (firm) and adds "Light touch here", so the exam works from the keyboard too.

## Where it lives

| Part | File |
| --- | --- |
| Pressure, levels, timing | `src/exam/palpation.ts` |
| Gesture, pressure loop, gauge, flinch, camera | `src/components/PatientModel.tsx` |
| Skin shader, gloved hands | `src/exam/pressVisuals.ts`, `assets/hands/` (MIT WebXR hand rig, see its LICENSE.md) |
| Light, firm and pressing-on writes | `src/screens/ExamScreen.tsx` |
| Rules for each pressure | `backend/exam.py` (`ExamResolver.resolve`), `Palpation.pressure` in `backend/models.py` |
| Trust deduction | `penalizeRoughExam` in `shared/trust.js`, applied by `useCasePatient` and the live voice server |
| Patient lines | `light_tender` and `pressed_too_hard` in `shared/patient-lines.json` |

The case data is unchanged: firm pressure gives the authored reaction and pain score, a light touch gives no
finding, and pressing on repeats the spot's authored pain score. No pain number is invented. An exam turn carries
`pressure` (`light`, `firm` or `excessive`), `after` (the painful press it continued) and `rough`.

Tests: `tests/test_press_palpation.py`, `tests-js/rough-exam.test.js`, `tests-ui/press-palpation.spec.ts`.
