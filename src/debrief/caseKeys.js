// Debrief answer keys for the three backend cases.
//
// coreTopics and exams mirror backend/cases/<id>/v1.json (overview + findings); tests-js/debrief.test.js
// fails if they drift. Only the fields the debrief needs are copied: the full instructor JSON
// (diagnosis, sources, landmarks) stays server-side. Facts are fetched live from
// GET /api/v1/sessions/{id}/debrief.
//
// planRubric is AUTHORED FOR THE DEBRIEF and is PROVISIONAL: it has not been reviewed by an instructor.
// Each item is met when the plan text matches any of its patterns (case-insensitive).
// The case diagnosis is NOT stored here: it comes from /debrief (case_diagnosis).

/** @type {Record<string, import('./caseKeys').CaseKey>} */
export const CASE_KEYS = {
  "wrist-fall": {
    caseId: "wrist-fall",
    patientName: "Nora Weber",
    title: "Wrist pain after a fall",
    coreTopics: ["mechanism", "timing", "location", "function"],
    exams: [
      { id: "right-snuffbox-press", side: "right", action: "palpation", maneuver: null, label: "Press the anatomical snuffbox (injured side)", finding: "Focal tenderness to palpation", painScore: 7, reactionText: "Ow, right there.",
        coaching: "Connect this focal tenderness to the suspected scaphoid fracture in this case and explain how it informed your imaging plan." },
      { id: "left-radial-wrist-press", side: "left", action: "palpation", maneuver: null, label: "Press the snuffbox on the other wrist for comparison", finding: "No tenderness on comparison", painScore: 0, reactionText: "That side feels fine. Just pressure." },
      { id: "right-wrist-extension", side: "right", action: "movement", maneuver: "wrist_extension", label: "Ask for active wrist extension (injured side)", finding: "Pain reproduced during active extension", painScore: 6, reactionText: "Oof, it gets sharp when I bend it back like that." },
    ],
    planRubric: [
      { id: "impression", label: "Names a suspected scaphoid fracture", weight: 2, patterns: ["scaphoid"] },
      { id: "imaging", label: "Requests wrist imaging", weight: 2, patterns: ["x-?ray", "radiograph", "imaging"] },
      { id: "immobilise", label: "Immobilises the wrist (splint / thumb spica)", weight: 2, patterns: ["splint", "spica", "immobili[sz]", "\\bcast\\b", "brace"] },
      { id: "occult", label: "Plans for an occult fracture (repeat imaging or MRI/CT if first film is normal)", weight: 2, patterns: ["repeat (x-?ray|imaging|film)", "\\bmri\\b", "\\bct\\b", "occult", "10\\s*(-|–|to)\\s*14 days"] },
      { id: "analgesia", label: "Offers analgesia", weight: 1, patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"] },
      { id: "safety-net", label: "Safety-nets (when to come back)", weight: 1, patterns: ["safety.?net", "return if", "come back if", "worse(n|ns|ning)?", "numb", "red flag"] },
      { id: "work", label: "Addresses her work concern (bakery trays)", weight: 1, patterns: ["\\bwork\\b", "shift", "tray", "lifting", "sick note", "off work"] },
    ],
  },
  "ankle-twist": {
    caseId: "ankle-twist",
    patientName: "Lena Ortiz",
    title: "Ankle pain after a twist",
    coreTopics: ["mechanism", "timing", "location", "function"],
    exams: [
      { id: "left-lateral-ankle-press", side: "left", action: "palpation", maneuver: null, label: "Press the lateral ankle soft tissue (injured side)", finding: "Focal soft-tissue tenderness to palpation", painScore: 6, reactionText: "Ah, that stings. Right where your finger is.",
        coaching: "Connect the location of the tenderness to the lateral ankle sprain in this case and explain how you accounted for fracture risk in your plan." },
      { id: "right-lateral-ankle-press", side: "right", action: "palpation", maneuver: null, label: "Press the other ankle for comparison", finding: "No tenderness on comparison", painScore: 0, reactionText: "No sting there. That ankle's fine." },
      { id: "left-active-inversion", side: "left", action: "movement", maneuver: "ankle_inversion", label: "Ask for active ankle inversion (injured side)", finding: "Lateral ankle pain during active inversion", painScore: 5, reactionText: "Yep, turning the sole in brings the sting back." },
    ],
    planRubric: [
      { id: "impression", label: "Names a suspected lateral ankle sprain", weight: 2, patterns: ["sprain", "ligament", "\\batfl\\b"] },
      { id: "fracture-rule", label: "Considers fracture (e.g. Ottawa ankle rules)", weight: 2, patterns: ["ottawa", "fracture", "bony tenderness", "x-?ray"] },
      { id: "acute-care", label: "Acute care (rest, ice, compression, elevation)", weight: 1, patterns: ["\\brice\\b", "\\bice\\b", "compress", "elevat", "peace"] },
      { id: "mobilise", label: "Early weight-bearing or mobilisation", weight: 1, patterns: ["weight.?bear", "mobili[sz]", "walk"] },
      { id: "analgesia", label: "Offers analgesia", weight: 1, patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"] },
      { id: "rehab", label: "Rehabilitation / physiotherapy", weight: 1, patterns: ["physio", "rehab", "exercise", "balance", "propriocept"] },
      { id: "safety-net", label: "Safety-nets (when to come back)", weight: 1, patterns: ["safety.?net", "return if", "come back if", "worse(n|ns|ning)?", "red flag"] },
    ],
  },
  "shoulder-overhead": {
    caseId: "shoulder-overhead",
    patientName: "Sam Idris",
    title: "Shoulder pain with overhead use",
    coreTopics: ["timing", "mechanism", "location", "function"],
    exams: [
      { id: "right-lateral-shoulder-press", side: "right", action: "palpation", maneuver: null, label: "Press the lateral shoulder below the acromion", finding: "Mild lateral tenderness to palpation", painScore: 3, reactionText: "A bit sore there. I can manage that." },
      { id: "right-active-overhead-raise", side: "right", action: "movement", maneuver: "overhead_raise", label: "Ask for an active overhead raise", finding: "Pain reproduced during active overhead elevation", painScore: 7, reactionText: "There it is. A sharp catch as my hand goes up. I'd like to lower it now.",
        coaching: "Connect the pain reproduced overhead to the case’s rotator cuff-related shoulder pain and explain what activities your plan would modify." },
    ],
    planRubric: [
      { id: "impression", label: "Names rotator cuff-related shoulder pain", weight: 2, patterns: ["rotator cuff", "subacromial", "impingement", "tendin(o|i)pathy", "tendinitis"] },
      { id: "activity", label: "Activity modification (limit overhead load)", weight: 2, patterns: ["avoid(ing)? overhead", "activity modif", "relative rest", "modify", "reduce overhead"] },
      { id: "rehab", label: "Physiotherapy / exercise programme", weight: 2, patterns: ["physio", "rehab", "exercise", "strengthen"] },
      { id: "analgesia", label: "Offers analgesia", weight: 1, patterns: ["analges", "paracetamol", "ibuprofen", "nsaid", "pain relief"] },
      { id: "review", label: "Review or escalation if not improving", weight: 1, patterns: ["review", "follow.?up", "refer", "injection", "imaging if", "ultrasound"] },
      { id: "safety-net", label: "Safety-nets (weakness, numbness, fever, night pain)", weight: 1, patterns: ["safety.?net", "red flag", "weakness", "numb", "fever", "night pain", "return if", "come back if"] },
    ],
  },
};

export function caseKeyFor(personaId) {
  return Object.prototype.hasOwnProperty.call(CASE_KEYS, personaId) ? CASE_KEYS[personaId] : undefined;
}
