// "What you should have asked": a plain-language question for every history topic the cases use.
// Keyed by topic so every case (and the scripted mock personas) share one list; a per-case entry overrides.
// tests-js/communication.test.js fails if a backend case gains a topic with no suggestion here.
import factTrust from "../../shared/fact-trust.json" with { type: "json" };

export const ASK_HINTS = {
  identity: "Can you tell me your name and how old you are?",
  smoking: "Do you smoke?",
  alcohol: "Do you drink alcohol?",
  recreational_drugs: "Do you use any recreational drugs?",
  regular_medications: "Do you take any medication regularly?",
  chief_complaint: "What brings you in today?",
  mechanism: "Can you walk me through exactly how it happened?",
  timing: "When did this start, and how has it been since?",
  location: "Can you show me where it hurts the most?",
  rest: "How does it feel when you keep it still?",
  aggravation: "Is there anything that makes it worse?",
  relief: "Has anything helped so far?",
  function: "What is it stopping you from doing day to day?",
  negatives: "Any numbness, tingling, or problems moving your fingers or toes?",
  swelling: "Have you noticed any swelling or bruising?",
  medications: "Have you taken anything for it, or do you take any regular medicines?",
  allergies: "Are you allergic to any medicines?",
  background: "Have you hurt this area before, or do you have any ongoing health problems?",
  social: "What do you do for work, and what does a normal day look like for you?",
  concern: "What worries you most about this?",
  progress: "Is it getting better, worse, or staying the same?",
  sensation: "Does it feel normal when I touch the skin around it?",
  weakness: "Does it feel weak, or does it give way?",
  head_injury: "Did you hit your head or black out at all?",
  fever: "Have you felt feverish or generally unwell?",
  substances: "I ask everyone this, so I can plan safely: do you smoke or drink alcohol?",
  household: "Who is at home with you, and is there anyone who can help while this heals?",
  dominance: "Are you right- or left-handed?",
  hobbies: "Is there anything you do for fun that this is getting in the way of?",
  work_capacity: "How is this affecting what you can do at work?",
  pain_quality: "How would you describe the pain: sharp, dull, burning, throbbing?",
  radiation: "Does the pain spread anywhere else?",
};

/** Case-specific wording where the generic question would be misleading. */
const CASE_HINTS = {
  "ankle-twist": { function: "Can you walk on it? What can't you do at the moment?" },
  "shoulder-overhead": { mechanism: "Did anything set it off, like a change in work or sport?", function: "Which movements or tasks are hardest right now?" },
};

/** Suggested question for a missed fact, plus the trust level the patient needs before sharing it (if gated). */
export function askHint(caseId, topic) {
  const question = CASE_HINTS[caseId]?.[topic] ?? ASK_HINTS[topic] ?? null;
  const minTrust = factTrust[caseId]?.[topic] ?? null;
  return question || minTrust != null ? { question, minTrust } : null;
}
