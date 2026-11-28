# Communication penalties and patient withdrawal

## Student experience

A patient who feels pressured can set a boundary and give the student an opportunity to repair the conversation. If the patient ends the consultation, Talk and Examine end together. The student can still write notes, submit a diagnosis and written plan, and review the evidence already collected.

## What earns a deduction

The new communication ledger starts at zero. Each evidenced incident deducts one point, capped at one deduction per original exchange. A repair closes the escalation and preserves the historical deduction. The existing trust score governs fact disclosure, and the existing plan rubric scores the plan. Neither consumes the communication deduction. The report can say “1 communication deduction” and link to the exchange without inventing an overall grade.

| Student action | Required evidence | Simulator response |
| --- | --- | --- |
| Directly insults the patient | A verbatim, unambiguous insult addressed to the patient, such as “You are an idiot.” | Deduct one point. The patient sets a boundary about respectful speech. |
| Pressures the patient to override a refusal | A delivered, topic-specific refusal and a new demand clearly referring to it, such as “I know you said no. Answer that question anyway.” | Deduct one point. The patient restates the boundary. The restricted fact stays private. |
| Asks a sensitive question, repeats an unheard question, asks a neutral quantity question, or quotes someone else's insult | No qualifying violation. “Did anyone call you an idiot?” and “How many drinks a week?” are examples. | Zero. Apply the usual case and coaching rules. |
| Talks over the patient or uses wording that might sound blaming | The existing trust rubric owns these signals and requires patient-linked evidence for a trust drop. | Zero in this overlay. A cut-off audio event alone supplies no evidence of intent. |

## When a patient can end the consultation

1. On the first qualifying incident, give an authored boundary. For example, “Please speak to me respectfully.”
2. If a distinct student turn violates the same boundary after the student received it, give a final warning. For example, “If you speak to me that way again, I may end this consultation.”
3. Only another distinct violation of that boundary after the final warning makes the encounter eligible for withdrawal. Pilot proposal: one 10% draw per eligible encounter. Store the outcome once. Retries, replay and additional turns do not create extra draws. All other encounters have zero chance of a simulator-initiated early ending. The 10% is a design choice for eligible encounters. Measure the overall rate in a pilot.
4. A specific repair before withdrawal clears that boundary. “I shouldn't have called you that. Would you like to continue?” or “We can leave that topic. What would you like to discuss?” are examples. A neutral intervening question on its own does not erase a warning about insults. A student who respects a privacy refusal may move on freely. A later incident after repair starts again with a first warning. A failed draw produces a boundary response and the usual single deduction. Explicit withdrawal is final for that encounter.

Text counts a warning once it is shown. Voice counts it when fully played before the next student input started, including typed input during a voice consultation. If delivery is missing or cut off, keep the previous escalation level and make the boundary available again. Deductions for directly evidenced insults are still recorded. Patient lines used for boundaries, repair or withdrawal contain no case facts.

## Runtime and review contract

- Record the decision at the case service shared by text and voice. Reuse the encounter's revision, request ID and case sequence. Each incident records the original student quote, reason, topic or boundary, the related warning sequence and its patient wording. Preserve any earlier evidence and scores.
- On withdrawal, store the terminal sequence and closing line once. Reject later patient questions, fact lookups, exams and new patient plan reactions. Keep session reads, written diagnosis, notes, submission, debrief and export available. Opening another station cannot reopen contact. A new encounter clears the state.
- In a withdrawn encounter, show the patient's closing line and the original exchange in the review. Label opportunities that ended with the visit as unassessed. Keep findings already heard or asked in their observed state. An ordinary privacy refusal, a lost connection, an unavailable session or cut-off audio cannot establish withdrawal. Legacy logs without an outcome have no measured withdrawal.
- Track withdrawals per eligible encounter and per all encounters separately. Inspect neutral, repaired and misattributed examples alongside the rate. Existing trust evaluations predate this feature.

### Integration points

| Owner | Existing entry point | What the implementation needs |
| --- | --- | --- |
| Case service | `backend/main.py`, `backend/models.py`, `backend/sessions.py` | Decide the patient response once inside the existing session write. Return the recorded outcome through session history and debrief. |
| Text and voice | `src/encounter/useCasePatient.ts`, `src/voice/useRealtimePatient.ts`, `server/patient/live.js` | Supply the contact phase and the last boundary delivered before input started. Voice already captures the last fully played sequence. The case-service utterance currently does not receive it. |
| Report and submission | `src/screens/DebriefScreen.tsx`, `backend/teaching.py` | Read the recorded terminal turn when present. Keep diagnosis submission available and attribute feedback to the original exchange. |

## Acceptance scenarios

| Scenario | Expected outcome |
| --- | --- |
| Student gets a privacy refusal and moves on | Zero deductions. Talk and Examine stay available. |
| Two direct insults in one turn, then a network retry | One deduction and one boundary, with the original exchange ID. |
| Second insult begins during audio playback of the first warning | No escalation from that warning. No fact heard from interrupted audio. |
| Student repairs after the final warning, then later insults the patient again | First boundary again. Historical deductions remain. No withdrawal draw on that turn. |
| Repeated violation after two delivered warnings, with each draw outcome exercised | Closing outcome locks patient contact, continuing outcome leaves contact available. Later retries reproduce the original result. |
| Patient withdraws after an exam, before the written diagnosis | Previous exam and transcript remain accessible. New Talk and Examine actions stop. The student's submitted diagnosis and the case diagnosis appear in review. |
