# The results visit: breaking the news

The challenge brief names two things students practise with simulated-patient actors: history-taking and breaking
bad news. The interview covers the first. The results visit covers the second: once the plan is made, the imaging
result comes back and the student goes in to tell the patient.

## Flow

1. **Plan** shows "The X-ray is back: tell Nora" (ultrasound for Sam).
2. **Talk** opens with the report in a card ("Result is back · Nora Weber has not heard it yet") and a SPIKES
   reminder. The student talks, by voice or text, as in the interview.
3. **Debrief** adds "Breaking the news (SPIKES)": each step met or missed, the student's own words as evidence, a
   tip for each missed step, when and how the news landed, unexplained terms, and every moment the student moved on
   while the patient was upset.

## The patients

| Patient | Result (authored, `backend/results/<case>.json`) | What they worry about |
| --- | --- | --- |
| Nora | X-ray: undisplaced scaphoid waist fracture | Tomorrow's shift carrying trays |
| Sam | Ultrasound: partial-thickness supraspinatus tear with bursitis | Full shelving shifts without asking colleagues |
| Lena | X-ray: no fracture, lateral ligament sprain (mostly good news) | Playing the drums at Saturday's show |

The worries come from each case's own `concern` fact. The results are authored to fit each case's suspected
diagnosis and still need mentor review.

## How the patient behaves

The engine (`backend/results_visit.py`) is deterministic and grounded. Every reply is an authored line in the
patient's voice; the patient never states the result or any clinical fact, only reacts to what the student says.

- Before the news: a good moment, what they expect, how much they want to know, each in character
  ("You wanted to check whether it's broken. I'm hoping it's just a bad sprain.").
- **The news.** After a warning shot or preparation: "Oh. So it is broken." Cold: "Wait. Broken? Just like that?"
  A medical term gets "Sorry, scaphoid? You'll have to put that in normal words for me." Then the patient's emotional
  cue: "Brilliant. And I'm meant to carry trays tomorrow." The face turns distressed and a live voice sounds it.
- **Emotions.** An empathic response (naming, understanding, supporting or exploring, after NURSE) lets the patient
  say what is really on their mind. Moving straight to the cast counts as a missed cue: "Sorry, I'm still stuck on the
  broken bit." Explaining a word they asked about is not ignoring them.
- **Strategy.** A plan that meets their worry settles them ("If I can sort something out with work, I can live with
  that."); a plan that doesn't brings the worry back.
- **Accuracy.** News that contradicts the result ("it's just a sprain") is believed ("Oh, thank goodness. So I can
  work tomorrow?") and flagged in the review. Correcting it later gets "Hang on. A minute ago you said it wasn't
  broken."
- Good news (Lena) needs no warning shot, but still has a worry to meet.

## Scoring

SPIKES (Baile et al., The Oncologist 2000), plus accuracy:

| Step | Met when |
| --- | --- |
| S Setting | The student checked it was a good moment or the patient was comfortable |
| P Perception | Before the news, the student asked what the patient understood or expected |
| I Invitation | Before the news, the student asked how much the patient wanted to know |
| ! Accuracy | Nothing the student said contradicted the result |
| K Knowledge | A warning shot before bad news, and no medical term left unexplained |
| E Emotions | The patient's reaction was acknowledged, and never passed over |
| S Strategy and summary | The plan met the patient's worry, and the student checked understanding |

`POST /api/v1/sessions/{id}/results` starts the visit; `GET /api/v1/sessions/{id}/results-review` returns the review.
Teacher-built cases have no authored result, so they have no results visit.

Tests: `tests/test_results_visit.py`, `tests-ui/results-visit.spec.ts`.
