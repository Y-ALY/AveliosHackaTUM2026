// Plan extras (Ou): booking an appointment and the patient's reaction to the plan.
//
// Everything here works on the existing free-text Plan, so the debrief's planRubric
// scoring (src/debrief/caseKeys.js) keeps working unchanged. Text and voice use the same authored reactions.

export const SPECIALTIES = [
  "Fracture clinic",
  "Hand clinic",
  "Orthopaedics",
  "Physiotherapy",
  "Sports medicine",
  "Radiology (imaging)",
  "GP review",
  "Supervising clinician review",
  "Gynaecology",
  "Urology",
  "Emergency department today",
];

export const TIMINGS = ["today", "within 1 week", "within 2 weeks", "within 6 weeks", "routine"];
export const NO_FOLLOW_UP = "No follow-up needed";
const noFollowUpDecision = "Follow-up decision: No follow-up needed.";

/** The line a booking adds to the Management section. */
export function bookingLine(specialty, timing) {
  if (specialty === NO_FOLLOW_UP) return noFollowUpDecision;
  return `Referral booked: ${specialty}, ${timing}.`;
}

/** Returns the management text with the booking appended on its own line. */
export function addBooking(management, specialty, timing, caseId) {
  const services = caseId ? pickList(caseId).referral.map(option => option.label) : allServices;
  if (!services.includes(specialty) || !TIMINGS.includes(timing)) return management;
  const lines = String(management ?? "").split("\n").map(line => line.trim());
  if (lines.includes(noFollowUpDecision) || TIMINGS.some(t => lines.includes(`Referral booked: ${NO_FOLLOW_UP}, ${t}.`))) return management;
  const appointments = appointmentsIn(management, caseId);
  if (specialty === NO_FOLLOW_UP ? appointments.length : appointments.some(a => a.service === specialty)) return management;
  if (specialty === "Emergency department today" && timing !== "today") return management;
  return appendLine(management, bookingLine(specialty, timing));
}

/** Only an authored service and timing form a simulated appointment. */
export function appointmentsIn(management, caseId) {
  const services = caseId ? pickList(caseId).referral.map(option => option.label) : allServices;
  const appointments = [];
  for (const line of new Set(String(management ?? "").split("\n").map(line => line.trim()))) {
    const parts = /^Referral booked: (.+), ([^,]+)\.$/.exec(line);
    if (parts && parts[1] !== NO_FOLLOW_UP && services.includes(parts[1]) && TIMINGS.includes(parts[2])
      && (parts[1] !== "Emergency department today" || parts[2] === "today") && !appointments.some(a => a.service === parts[1])) {
      appointments.push({ service: parts[1], timing: parts[2] });
    }
  }
  return appointments;
}

/** Every valid booking line, keeping a service booked again for a different time
 *  (e.g. a referral today and a follow-up at the same clinic in six weeks). */
export function bookingEntries(management, caseId) {
  const services = caseId ? pickList(caseId).referral.map(option => option.label) : allServices;
  const entries = [];
  for (const line of new Set(String(management ?? "").split("\n").map(line => line.trim()))) {
    const parts = /^Referral booked: (.+), ([^,]+)\.$/.exec(line);
    if (parts && parts[1] !== NO_FOLLOW_UP && services.includes(parts[1]) && TIMINGS.includes(parts[2])
      && (parts[1] !== "Emergency department today" || parts[2] === "today")) {
      entries.push({ service: parts[1], timing: parts[2] });
    }
  }
  return entries;
}

function validBooking(service, timing, caseId) {
  const services = caseId ? pickList(caseId).referral.map(option => option.label) : allServices;
  return services.includes(service) && TIMINGS.includes(timing) && (service !== "Emergency department today" || timing === "today");
}

/** A referral uses the existing booking line. It ignores the follow-up decision and allows one referral per service. */
export function addReferral(management, service, timing, caseId, referralLines = []) {
  if (service === NO_FOLLOW_UP || !validBooking(service, timing, caseId)) return management;
  const lines = String(management ?? "").split("\n").map(line => line.trim());
  const line = bookingLine(service, timing);
  if (lines.includes(line) || referralLines.some(sent => sent.startsWith(`Referral booked: ${service}, `))) return management;
  return appendLine(management, line);
}

/** A follow-up uses the existing booking line (or the no-follow-up decision). Lines sent as referrals do not count. */
export function addFollowUp(management, service, timing, caseId, referralLines = []) {
  const lines = String(management ?? "").split("\n").map(line => line.trim());
  const decided = lines.includes(noFollowUpDecision);
  const followUps = bookingEntries(management, caseId).filter(entry => !referralLines.includes(bookingLine(entry.service, entry.timing)));
  if (service === NO_FOLLOW_UP) return decided || followUps.length ? management : appendLine(management, noFollowUpDecision);
  if (decided || !validBooking(service, timing, caseId) || followUps.some(entry => entry.service === service)) return management;
  const line = bookingLine(service, timing);
  return lines.includes(line) ? management : appendLine(management, line);
}

/** Which booking lines are still referrals after Management is edited by hand.
 *  A kept line stays; a referral whose line was edited follows the new same-service line that appeared in
 *  that edit, and survives incomplete text while it is being typed; a cleared referral is forgotten, so a
 *  later identical booking is a follow-up. */
export function reconcileReferrals(previous, next, referralLines) {
  const split = text => String(text ?? "").split("\n").map(line => line.trim()).filter(Boolean);
  const before = new Set(split(previous));
  const after = split(next);
  const service = line => /^Referral booked: (.+), [^,]+\.$/.exec(line)?.[1];
  const added = after.filter(line => !before.has(line) && service(line));
  const result = [];
  for (const line of referralLines) {
    if (after.includes(line)) { if (!result.includes(line)) result.push(line); continue; }
    const edited = added.find(candidate => service(candidate) === service(line) && !result.includes(candidate));
    if (edited) { result.push(edited); continue; }
    // Mid-edit (e.g. typing a new timing key by key) the line is briefly incomplete: keep the referral
    // while an incomplete line for the same service is still there; forget it once that line is gone.
    const prefix = `Referral booked: ${service(line)},`;
    if (after.some(text => text.startsWith(prefix) && !service(text))) result.push(line);
  }
  return result;
}

/** Each booking with its kind, for the session export (the plan text itself stays unchanged). */
export function planActions(management, referralLines, caseId) {
  const actions = bookingEntries(management, caseId).map(({ service, timing }) => ({
    kind: referralLines.includes(bookingLine(service, timing)) ? "referral" : "follow-up", service, timing,
  }));
  const lines = String(management ?? "").split("\n").map(line => line.trim());
  if (lines.includes(noFollowUpDecision)) actions.push({ kind: "follow-up-decision", service: NO_FOLLOW_UP, timing: null });
  return actions;
}

export function bookingsIn(management) {
  return appointmentsIn(management).map(({ service, timing }) => bookingLine(service, timing));
}

/** Only the four plan sections drive patient reactions and plan scoring. */
export function planToText(plan) {
  return Object.entries(plan ?? {})
    .filter(([key, value]) => key !== "clinical_reasoning" && typeof value === "string" && value.trim())
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n\n");
}

export function chartToText(plan) {
  return [planToText(plan), plan?.clinical_reasoning?.trim() && `Differential & reasoning: ${plan.clinical_reasoning}`]
    .filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------------------
// Pick-lists. PROVISIONAL teaching content (not instructor-reviewed), like the
// debrief planRubric. verdict: "good" | "okay" | "wrong"; reason is shown in the
// debrief so a wrong pick is explained. Picks are written into the plan text as
// "Medication: <label>." or "Referral booked: <label>, <timing>." lines.

const STRONG_OPIOID = { id: "strong-opioid", label: "Strong opioid (e.g. oxycodone)", verdict: "wrong", reason: "The case gives no indication for a strong opioid. Explain the expected benefit in light of sedation and dependence risk." };
const ANTIBIOTICS = { id: "antibiotics", label: "Antibiotics", verdict: "wrong", reason: "There is no wound or sign of infection, so antibiotics would not help." };
const PARACETAMOL = { id: "paracetamol", label: "Paracetamol", verdict: "good", reason: "The case gives credit for considering simple analgesia. Check prior use and individual suitability." };
const NEUROLOGY = { id: "neurology", label: "Neurology", verdict: "wrong", reason: "There is no numbness, weakness or other nerve sign. The problem is musculoskeletal." };

export const PICK_LISTS = {
  "wrist-fall": {
    medication: [
      PARACETAMOL,
      { id: "ibuprofen", label: "Ibuprofen (NSAID)", verdict: "okay", reason: "Helps pain, but check stomach, kidney and asthma history first. Some clinicians avoid NSAIDs while a fracture heals." },
      { id: "topical-nsaid", label: "Topical NSAID gel", verdict: "okay", reason: "Fine for mild pain, but it does not replace immobilising a suspected fracture." },
      STRONG_OPIOID,
      ANTIBIOTICS,
    ],
    referral: [
      { id: "fracture-clinic", label: "Fracture clinic", verdict: "good", reason: "A suspected scaphoid fracture needs immobilising and follow-up, even if the first X-ray looks normal." },
      { id: "hand-clinic", label: "Hand clinic", verdict: "good", reason: "Appropriate specialist follow-up for a suspected scaphoid fracture." },
      { id: "radiology", label: "Radiology (wrist X-ray)", verdict: "good", reason: "Scaphoid views are the first imaging step." },
      { id: "physio", label: "Physiotherapy", verdict: "okay", reason: "Useful later for stiffness, but not the first step while a fracture is suspected." },
      NEUROLOGY,
      { id: "no-follow-up", label: "No follow-up needed", verdict: "wrong", reason: "Scaphoid fractures are often missed on the first X-ray and can fail to heal. Always arrange follow-up." },
    ],
  },
  "ankle-twist": {
    medication: [
      PARACETAMOL,
      { id: "ibuprofen", label: "Ibuprofen (NSAID)", verdict: "good", reason: "A short course helps pain and swelling if there are no contraindications." },
      { id: "topical-nsaid", label: "Topical NSAID gel", verdict: "good", reason: "Reasonable for a sprain with fewer side effects than tablets." },
      { id: "steroid-injection", label: "Steroid injection into the ankle", verdict: "wrong", reason: "Not used for an acute sprain. It can weaken healing ligaments." },
      STRONG_OPIOID,
      ANTIBIOTICS,
    ],
    referral: [
      { id: "physio", label: "Physiotherapy", verdict: "good", reason: "Balance and strengthening exercises speed recovery and reduce re-injury." },
      { id: "gp-review", label: "GP review", verdict: "good", reason: "A check if pain or swelling are not settling." },
      { id: "radiology", label: "Radiology (ankle X-ray)", verdict: "okay", reason: "Only needed if the Ottawa ankle rules are positive (bone tenderness or unable to bear weight)." },
      { id: "orthopaedics", label: "Orthopaedics", verdict: "okay", reason: "Not needed for a simple sprain, only if it stays unstable or does not improve." },
      { id: "emergency", label: "Emergency department today", verdict: "wrong", reason: "She can walk and there is no deformity, so this is not an emergency." },
      NEUROLOGY,
    ],
  },
  "shoulder-overhead": {
    medication: [
      PARACETAMOL,
      { id: "ibuprofen", label: "Ibuprofen (NSAID)", verdict: "okay", reason: "A short course can help, after checking for contraindications." },
      { id: "steroid-injection", label: "Steroid injection (subacromial)", verdict: "okay", reason: "An option if exercise has not helped after some weeks, not the first step." },
      STRONG_OPIOID,
      ANTIBIOTICS,
    ],
    referral: [
      { id: "physio", label: "Physiotherapy", verdict: "good", reason: "Exercise-based rehab is the first-line treatment for rotator cuff-related pain." },
      { id: "gp-review", label: "GP review", verdict: "good", reason: "Review in a few weeks to check progress and escalate if needed." },
      { id: "ultrasound", label: "Radiology (ultrasound)", verdict: "okay", reason: "Only if it is not improving with rehab or a tear is suspected." },
      { id: "orthopaedic-surgeon", label: "Orthopaedic surgeon", verdict: "wrong", reason: "Too early. Surgery is considered after rehab has failed or for a traumatic full tear." },
      NEUROLOGY,
    ],
  },
};

const GENERIC = {
  medication: [PARACETAMOL, { id: "ibuprofen", label: "Ibuprofen (NSAID)", verdict: null, reason: "" }, STRONG_OPIOID, ANTIBIOTICS].map(o => ({ ...o, verdict: null, reason: "" })),
  referral: SPECIALTIES.map(label => ({ id: label, label, verdict: null, reason: "" })),
};
const allServices = [...new Set([...SPECIALTIES, ...Object.values(PICK_LISTS).flatMap(list => list.referral.map(option => option.label))])];

/** Pick-list options for a case (generic, unjudged options for unknown cases). */
export function pickList(caseId) {
  return PICK_LISTS[caseId] ?? GENERIC;
}

export function medicationLine(label) {
  return `Medication: ${label}.`;
}

export const PRESCRIPTION_PREFIX = "Prescription: ";

/** Appends a line to a plan field unless it is already there. */
export function appendLine(text, line) {
  const current = String(text ?? "").trimEnd();
  if (current.split("\n").some(l => l.trim() === line)) return text;
  return current ? `${current}\n${line}` : line;
}

/** Picked medications and signed prescriptions, in Management order. */
export function medicationsIn(management) {
  return String(management ?? "")
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.startsWith("Medication: ") || line.startsWith(PRESCRIPTION_PREFIX));
}

export function examChartRows(history, log) {
  const exams = history.filter(turn => turn.kind === "exam");
  const reactions = log.filter(event =>
    (event.speaker === "patient" && event.turn === 0 && event.delivery === "text") ||
    (event.speaker === "system" && event.delivery));
  return exams.map(turn => {
    // Reactions lack exam IDs. Pair repeated replies in order only when every occurrence is accounted for.
    const repeats = exams.filter(exam => exam.reply.text === turn.reply.text);
    const matches = reactions.filter(event => event.text === turn.reply.text);
    const recorded = log.find(event => event.caseSequence === turn.sequence);
    const time = recorded?.t ?? (repeats.length === matches.length ? matches[repeats.indexOf(turn)].t : undefined);
    const action = [turn.action?.replace(/^measure_/, ""), turn.maneuver].filter(Boolean).join(" · ").replaceAll("_", " ");
    const label = action.charAt(0).toUpperCase() + action.slice(1);
    const finding = turn.finding || `Patient: “${turn.reply.text}”`;
    return {
      sequence: turn.sequence, time,
      // A sided exam is on one limb: "left arm", not "left arms".
      site: [turn.side, (turn.side === "left" || turn.side === "right") ? turn.region?.replace(/^(arm|leg)s$/, "$1") : turn.region].filter(Boolean).join(" "),
      description: [label, finding].filter(Boolean).join(": "),
    };
  });
}

/**
 * Every pick-list choice found in the plan text, with its verdict and reason.
 * Only lines written by the pick-lists are judged, so free text is never misread.
 */
export function planChoices(caseId, planText) {
  const list = PICK_LISTS[caseId];
  if (!list) return [];
  const lines = String(planText ?? "").split("\n").map(line => line.trim().replace(/^management: /, ""));
  const choices = [];
  for (const option of list.medication) {
    if (lines.includes(medicationLine(option.label))) choices.push({ kind: "medication", ...option });
  }
  for (const option of list.referral) {
    // Every booked timing for this service, in plan order; the service is scored once.
    const timings = [...new Set(lines.map(line => {
      const parts = /^Referral booked: (.+), ([^,]+)\.$/.exec(line);
      return parts && parts[1] === option.label && TIMINGS.includes(parts[2]) ? parts[2] : null;
    }).filter(Boolean))];
    const timing = timings[0];
    // Older exported plans recorded the no-follow-up decision as a booking.
    if (option.label === NO_FOLLOW_UP && (timing || lines.includes(noFollowUpDecision))) {
      choices.push({ kind: "referral", ...option });
    } else if (timing) choices.push({ kind: "referral", timing, timings, ...option });
  }
  const order = { wrong: 0, okay: 1, good: 2 };
  return choices.sort((a, b) => order[a.verdict] - order[b.verdict]);
}

const re = source => new RegExp(source, "i");

const wristImaging = ["x-?ray", "radiograph", "imaging"];
const wristRepeatImaging = ["\\bmri\\b", "\\bct\\b", "occult", "repeat (x-?ray|imaging|film)"];
const wristSplint = ["splint", "spica", "immobili[sz]", "\\bcast\\b", "brace"];
const painRelief = ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"];
const wristWork = ["\\bwork\\b", "shift", "tray", "lifting", "sick note", "off work", "bakery"];

/**
 * Scripted reactions per backend case. Each rule fires when the plan text matches.
 * Personal details become eligible only after the patient has disclosed that topic.
 */
export const PLAN_REACTIONS = {
  "wrist-fall": {
    rules: [
      { patterns: wristImaging, line: "An X-ray. Fine, as long as I'm not stuck there all afternoon." },
      { patterns: wristRepeatImaging, line: "So it could still be broken even if the first picture looks fine?" },
      { patterns: wristSplint, line: "How long would I wear that?", socialLine: "How long would I wear that at the bakery?" },
      { patterns: painRelief, line: "Good. Something for the ache would help." },
    ],
    concern: { patterns: wristWork, addressed: "Okay. I'll check about tomorrow's shift, then.", missing: "And my shift tomorrow? You haven't said if I can work." },
  },
  "wrist-fall-maya": {
    rules: [
      { patterns: wristImaging, line: "Okay, an X-ray. Will someone go through the picture with me?" },
      { patterns: wristRepeatImaging, line: "Even if the first picture looks okay? I'm glad you're going to double-check." },
      { patterns: wristSplint, line: "Could you show me how you'd put the splint on?" },
      { patterns: painRelief, line: "Oh, yes, please. I'd really like something to take the edge off." },
    ],
    concern: { patterns: wristWork, addressed: "Thanks, that helps. I was really wondering what to tell work.", missing: "Can I ask about tomorrow's shift? I'm worried about what I'll be able to do." },
    fallback: "Could we go through that one step at a time? I'd like to make sure I've got it.",
  },
  "ankle-twist": {
    rules: [
      { patterns: ["x-?ray", "radiograph", "imaging"], line: "An X-ray? You think something's broken?" },
      { patterns: ["\\brice\\b", "\\bice\\b", "elevat", "compress"], line: "Ice and feet up. For how long?", socialLine: "Can I take breaks to ice it while I work as a sound tech?" },
      { patterns: ["crutch", "weight.?bear", "walk"], line: "So I can still walk on it? Slowly, I mean." },
      { patterns: ["physio", "rehab", "exercise", "balance"], line: "Exercises I can do. I'm good at practising." },
      { patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"], line: "Painkillers. Got it." },
    ],
    concern: { patterns: ["show", "gig", "saturday", "pedal", "perform", "band", "play"], addressed: "Okay. What should I watch for before Saturday's show?", missing: "But what about Saturday? Can I play the show or not?" },
  },
  "shoulder-overhead": {
    rules: [
      { patterns: ["physio", "rehab", "exercise", "strengthen"], line: "Exercises. I can do those. How often?" },
      { patterns: ["avoid(ing)? overhead", "activity modif", "relative rest", "modify", "reduce overhead"], line: "How long should I avoid reaching up?", socialLine: "How long should I avoid reaching up at the library?" },
      { patterns: ["injection"], line: "An injection. I'd rather try the exercises first, if that's all right." },
      { patterns: ["ultrasound", "imaging", "\\bmri\\b", "x-?ray"], line: "A scan. Is that because you think something is torn?" },
      { patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"], line: "All right. How often would I take that?" },
    ],
    concern: { patterns: ["\\bwork\\b", "shift", "shelv", "duties", "\\bjob\\b"], addressed: "When can I try a full shelving shift again?", missing: "What about my shelving shifts? When could I do the upper rows again?" },
  },
};

const FALLBACK = "Okay. Could you go through that once more, in simpler words?";
const UNKNOWN_CASE = "Okay, thank you. What should I do first?";

/** Up to `max` matching rule lines, followed by a concern only if the student heard it. */
/** Every authored plan reaction for a case: the only lines the live voice may speak for a plan. */
export function authoredPlanLines(caseId) {
  const reactions = PLAN_REACTIONS[caseId];
  if (!reactions) return [UNKNOWN_CASE];
  return [...reactions.rules.flatMap(rule => [rule.line, ...(rule.socialLine ? [rule.socialLine] : [])]),
    reactions.concern.addressed, reactions.concern.missing, reactions.fallback ?? FALLBACK];
}

export function planReactions(caseId, plan, max = 3, revealedFacts = []) {
  const reactions = PLAN_REACTIONS[caseId];
  const text = planToText(plan);
  if (!text.trim()) return [];
  if (!reactions) return [UNKNOWN_CASE];
  const lines = reactions.rules
    .filter(rule => rule.patterns.some(p => re(p).test(text)))
    .slice(0, max)
    .map(rule => revealedFacts.includes("social") && rule.socialLine ? rule.socialLine : rule.line);
  const { concern } = reactions;
  if (revealedFacts.includes("concern")) {
    lines.push(concern.patterns.some(p => re(p).test(text)) ? concern.addressed : concern.missing);
  }
  return lines.length ? lines : [reactions.fallback ?? FALLBACK];
}
