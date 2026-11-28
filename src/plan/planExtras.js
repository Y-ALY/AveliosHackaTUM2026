// Plan extras (Ou): booking an appointment and the patient's reaction to the plan.
//
// Everything here works on the existing free-text Plan, so the debrief's planRubric
// scoring (src/debrief/caseKeys.js) keeps working unchanged. Reaction lines are
// AUTHORED SIMULATION DATA for the scripted fallback (case-text and mock modes).
// In live voice the patient reacts on their own.

export const SPECIALTIES = [
  "Fracture clinic",
  "Hand clinic",
  "Orthopaedics",
  "Physiotherapy",
  "Sports medicine",
  "Radiology (imaging)",
  "GP review",
];

export const TIMINGS = ["today", "within 1 week", "within 2 weeks", "within 6 weeks", "routine"];

/** The line a booking adds to the Management section. */
export function bookingLine(specialty, timing) {
  return `Referral booked: ${specialty}, ${timing}.`;
}

/** Returns the management text with the booking appended on its own line. */
export function addBooking(management, specialty, timing) {
  const line = bookingLine(specialty, timing);
  const text = String(management ?? "").trimEnd();
  return text ? `${text}\n${line}` : line;
}

/** All booking lines currently in the management text. */
export function bookingsIn(management) {
  return String(management ?? "")
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.startsWith("Referral booked: "));
}

/** Flattens the plan the same way App does for the debrief. */
export function planToText(plan) {
  return Object.entries(plan ?? {})
    .filter(([, value]) => typeof value === "string" && value.trim())
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n\n");
}

const re = source => new RegExp(source, "i");

/**
 * Scripted reactions per backend case. Each rule fires when the plan text matches.
 * `concern` is what the patient worries about; if the plan never addresses it,
 * the patient asks about it at the end.
 */
export const PLAN_REACTIONS = {
  "wrist-fall": {
    rules: [
      { patterns: ["x-?ray", "radiograph", "imaging"], line: "An X-ray. Fine, as long as I'm not stuck there all afternoon." },
      { patterns: ["\\bmri\\b", "\\bct\\b", "occult", "repeat (x-?ray|imaging|film)"], line: "So it could still be broken even if the first picture looks fine?" },
      { patterns: ["splint", "spica", "immobili[sz]", "\\bcast\\b", "brace"], line: "How long would I wear that? I need both hands for the trays." },
      { patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"], line: "Good. Something for the ache would help me sleep." },
    ],
    concern: { patterns: ["\\bwork\\b", "shift", "tray", "lifting", "sick note", "off work", "bakery"], addressed: "Okay. I'll call the bakery tonight then.", missing: "And my shift tomorrow? You haven't said if I can work." },
  },
  "ankle-twist": {
    rules: [
      { patterns: ["x-?ray", "radiograph", "imaging"], line: "An X-ray? You think something's broken?" },
      { patterns: ["\\brice\\b", "\\bice\\b", "elevat", "compress"], line: "Ice and feet up. My bandmates will love that." },
      { patterns: ["crutch", "weight.?bear", "walk"], line: "So I can still walk on it? Slowly, I mean." },
      { patterns: ["physio", "rehab", "exercise", "balance"], line: "Exercises I can do. I'm good at practising." },
      { patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"], line: "Painkillers. Got it." },
    ],
    concern: { patterns: ["show", "gig", "saturday", "pedal", "perform", "band", "play"], addressed: "Okay. I'll tell the band I'm taking it easy until Saturday.", missing: "But what about Saturday? Can I play the show or not?" },
  },
  "shoulder-overhead": {
    rules: [
      { patterns: ["physio", "rehab", "exercise", "strengthen"], line: "Exercises. I can do those. How often?" },
      { patterns: ["avoid(ing)? overhead", "activity modif", "relative rest", "modify", "reduce overhead"], line: "So someone else does the top rows for a while. I'll have to ask, I suppose." },
      { patterns: ["injection"], line: "An injection. I'd rather try the exercises first, if that's all right." },
      { patterns: ["ultrasound", "imaging", "\\bmri\\b", "x-?ray"], line: "A scan. Is that because you think something is torn?" },
      { patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"], line: "I've been trying not to take much. But all right." },
    ],
    concern: { patterns: ["\\bwork\\b", "shift", "shelv", "duties", "\\bjob\\b"], addressed: "Good. I can keep my shifts then, just not the top shelves.", missing: "Can I keep working in the meantime? I don't want to leave the team short." },
  },
};

const FALLBACK = "Okay. Could you go through that once more, in simpler words?";
const UNKNOWN_CASE = "Okay, thank you. What should I do first?";

/** Scripted patient lines for a plan: up to `max` matching rules, then the concern line. */
export function planReactions(caseId, plan, max = 3) {
  const reactions = PLAN_REACTIONS[caseId];
  const text = planToText(plan);
  if (!text.trim()) return [];
  if (!reactions) return [UNKNOWN_CASE];
  const lines = reactions.rules
    .filter(rule => rule.patterns.some(p => re(p).test(text)))
    .slice(0, max)
    .map(rule => rule.line);
  const { concern } = reactions;
  lines.push(concern.patterns.some(p => re(p).test(text)) ? concern.addressed : concern.missing);
  return lines.length ? lines : [FALLBACK];
}

/** The "[Doctor action: …]" event sent to the live voice patient. */
export function planEvent(plan) {
  const parts = [
    ["Summary", plan?.summary],
    ["Working diagnosis", plan?.differential],
    ["Investigations", plan?.investigations],
    ["Management", plan?.management],
  ]
    .filter(([, value]) => typeof value === "string" && value.trim())
    .map(([label, value]) => `${label}: ${value.trim().replace(/\s+/g, " ")}`);
  return `[Doctor action: The doctor explains the plan to you. ${parts.join(" | ")}. React in character in 1 to 3 short sentences: ask about or push back on whatever worries you most, especially how it affects your work or plans.]`;
}
