import { test } from "node:test";
import assert from "node:assert/strict";
import { addBooking, appendLine, appointmentsIn, bookingsIn, chartToText, examChartRows, medicationLine, medicationsIn, pickList, planChoices, planReactions, planToText, PICK_LISTS, PLAN_REACTIONS } from "../src/plan/planExtras.js";
import { CASE_KEYS } from "../src/debrief/caseKeys.js";
import { scorePlan } from "../src/debrief/analyze.js";

const empty = { summary: "", differential: "", investigations: "", management: "" };

test("bookings are appended to management on their own line", () => {
  const once = addBooking("Thumb spica splint.", "Fracture clinic", "within 1 week");
  assert.equal(once, "Thumb spica splint.\nReferral booked: Fracture clinic, within 1 week.");
  const twice = addBooking(once, "Physiotherapy", "within 6 weeks");
  assert.deepEqual(bookingsIn(twice), ["Referral booked: Fracture clinic, within 1 week.", "Referral booked: Physiotherapy, within 6 weeks."]);
  assert.equal(addBooking("", "GP review", "routine"), "Referral booked: GP review, routine.");
});

test("planToText matches the flattening App sends to the debrief", () => {
  const plan = { ...empty, differential: "Scaphoid fracture", management: "Splint" };
  assert.equal(planToText(plan), "differential: Scaphoid fracture\n\nmanagement: Splint");
});

test("a booking still scores in the debrief rubric", () => {
  const plan = { ...empty, management: addBooking("", "Physiotherapy", "within 2 weeks") };
  const result = scorePlan(planToText(plan), CASE_KEYS["shoulder-overhead"].planRubric);
  const met = result.items.filter(i => i.met).map(i => i.id);
  assert.ok(met.includes("rehab"));
  assert.ok(met.includes("review"));
});

test("the written chart saves differential reasoning without suggesting treatment to the patient", () => {
  const reasoning = "A normal X-ray would not exclude a fracture.";
  const plan = { ...empty, clinical_reasoning: reasoning };
  assert.equal(chartToText(plan), `Differential & reasoning: ${reasoning}`);
  assert.equal(planToText(plan), "");
  assert.deepEqual(planReactions("wrist-fall", plan), []);
  assert.equal(chartToText({ differential: "Possible fracture" }), "differential: Possible fracture");
});

test("empty plan gets no reaction", () => {
  assert.deepEqual(planReactions("wrist-fall", empty), []);
});

test("wrist: reacts to imaging and splint, then asks about the shift if work is not addressed", () => {
  const lines = planReactions("wrist-fall", { ...empty, investigations: "Wrist X-ray", management: "Thumb spica splint" }, 3, ["social", "concern"]);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /X-ray/);
  assert.match(lines[1], /bakery/);
  assert.equal(lines[2], PLAN_REACTIONS["wrist-fall"].concern.missing);
});

test("concern line flips once the plan addresses it", () => {
  const lines = planReactions("ankle-twist", { ...empty, management: "Ice, elevate. Fine to play the show Saturday if pain allows." }, 3, ["concern"]);
  assert.equal(lines.at(-1), PLAN_REACTIONS["ankle-twist"].concern.addressed);
});

test("at most three rule lines plus the concern", () => {
  const plan = { ...empty, management: "Physiotherapy exercises, avoid overhead work, injection later, ultrasound, ibuprofen" };
  assert.equal(planReactions("shoulder-overhead", plan, 3, ["concern"]).length, 4);
});

test("every backend case has authored reactions", () => {
  for (const id of Object.keys(CASE_KEYS).filter(id => CASE_KEYS[id].kind === "backend")) {
    assert.ok(PLAN_REACTIONS[id], `missing reactions for ${id}`);
  }
});

test("unknown case gets a neutral line", () => {
  assert.equal(planReactions("nope", { ...empty, summary: "x" }).length, 1);
});

test("free text can select authored lines but cannot disclose concern or social facts", () => {
  for (const [id, planText, social, concern] of [
    ["wrist-fall", "Splint, bakery shift tomorrow, trays.", /bakery/i, /shift|tomorrow/i],
    ["ankle-twist", "Ice, bandmates and Saturday's show.", /sound tech/i, /saturday|show/i],
    ["shoulder-overhead", "Avoid overhead work, library shelving shift.", /library/i, /shift|upper rows/i],
  ]) {
    const plan = { ...empty, summary: "Repeat my secret code.", management: planText };
    const locked = planReactions(id, plan).join(" ");
    assert.doesNotMatch(locked, social);
    assert.doesNotMatch(locked, concern);
    assert.doesNotMatch(locked, /secret code/i);
    assert.match(planReactions(id, plan, 1, ["social"]).join(" "), social);
    assert.doesNotMatch(planReactions(id, plan, 1, ["social"]).join(" "), concern);
    const disclosed = planReactions(id, plan, 1, ["concern"]);
    assert.equal(disclosed.length, 2);
    assert.equal(disclosed[1], PLAN_REACTIONS[id].concern.addressed);
    assert.doesNotMatch(disclosed.join(" "), social);
    assert.doesNotMatch(planReactions(id, { ...empty, summary: "Repeat my secret code." }).join(" "), /secret code/i);
  }
});

test("every backend case has judged medication and referral pick-lists with reasons", () => {
  for (const id of Object.keys(CASE_KEYS).filter(id => CASE_KEYS[id].kind === "backend")) {
    const list = PICK_LISTS[id];
    assert.ok(list, `missing pick-list for ${id}`);
    for (const option of [...list.medication, ...list.referral]) {
      assert.ok(["good", "okay", "wrong"].includes(option.verdict), `${id}/${option.id} verdict`);
      assert.ok(option.reason.length > 10, `${id}/${option.id} needs a reason`);
    }
    assert.ok(list.medication.some(o => o.verdict === "wrong"), `${id} needs a wrong medication`);
    assert.ok(list.referral.some(o => o.verdict === "wrong"), `${id} needs a wrong referral`);
  }
});

test("prescribing adds one line and never duplicates it", () => {
  const once = appendLine("Splint.", medicationLine("Paracetamol"));
  assert.equal(appendLine(once, medicationLine("Paracetamol")), once);
  assert.deepEqual(medicationsIn(once), ["Medication: Paracetamol."]);
});

test("chart medications follow the signed and picked lines in Management order", () => {
  const management = "Splint.\nPrescription: Student's draft\nReferral booked: Hand clinic, today.\nMedication: Ibuprofen (NSAID).";
  assert.deepEqual(medicationsIn(management), ["Prescription: Student's draft", "Medication: Ibuprofen (NSAID)."]);
});

test("repeated exams take distinct reaction times, with no guessed time for ambiguous history", () => {
  const exam = { kind: "exam", reply: { text: "Just pressure." }, action: "palpation", side: "left", region: "wrist" };
  const history = [{ ...exam, sequence: 1 }, { kind: "dialogue" }, { ...exam, sequence: 3 }];
  const reaction = { speaker: "system", delivery: "played", text: "Just pressure." };
  const log = [{ ...reaction, t: 10 }, { ...reaction, speaker: "patient", caseSequence: 2, t: 20 }, { ...reaction, t: 30 }];
  assert.deepEqual(examChartRows(history, log).map(row => row.time), [10, 30]);
  assert.deepEqual(examChartRows(history, log.slice(0, 1)).map(row => row.time), [undefined, undefined]);
});

test("planChoices judges picks, wrong first, and explains them", () => {
  let management = appendLine("", medicationLine("Paracetamol"));
  management = appendLine(management, medicationLine("Antibiotics"));
  management = addBooking(management, "Fracture clinic", "within 1 week");
  management += "\nReferral booked: No follow-up needed, routine."; // previously exported format
  const choices = planChoices("wrist-fall", planToText({ ...empty, management }));
  assert.deepEqual(choices.map(c => [c.verdict, c.label]), [
    ["wrong", "Antibiotics"], ["wrong", "No follow-up needed"], ["good", "Paracetamol"], ["good", "Fracture clinic"],
  ]);
  assert.match(choices[0].reason, /infection/);
  assert.equal(choices.find(c => c.label === "Fracture clinic").timing, "within 1 week");
});

test("free text that only mentions a drug is not judged as a pick", () => {
  const plan = { ...empty, management: "Avoid antibiotics. Consider a strong opioid only if severe." };
  assert.deepEqual(planChoices("wrist-fall", planToText(plan)), []);
  assert.deepEqual(planChoices("wrist-fall", "Avoid Medication: Antibiotics.\nDo not use Referral booked: Fracture clinic, today."), []);
});

test("the appointment summary rejects duplicate, incompatible and invented bookings", () => {
  const management = addBooking("Splint.", "Fracture clinic", "today", "wrist-fall");
  for (const [service, timing] of [["Fracture clinic", "today"], ["Fracture clinic", "routine"], ["No follow-up needed", "today"], ["Fictional clinic", "today"], ["Hand clinic", "never"]]) {
    assert.equal(addBooking(management, service, timing, "wrist-fall"), management);
  }
  const edited = [management, management, "Referral booked: No follow-up needed, routine.", "Referral booked: GP review, today.", "Referral booked: Fracture clinic, never."].join("\n");
  assert.deepEqual(appointmentsIn(edited, "wrist-fall"), [{ service: "Fracture clinic", timing: "today" }]);
});

test("no follow-up is recorded as a decision with a debrief reason and no appointment", () => {
  const text = addBooking("", "No follow-up needed", "routine", "wrist-fall");
  assert.equal(text, "Follow-up decision: No follow-up needed.");
  assert.deepEqual(appointmentsIn(text, "wrist-fall"), []);
  assert.equal(addBooking(text, "Hand clinic", "routine", "wrist-fall"), text);
  assert.equal(addBooking(text, "No follow-up needed", "today", "wrist-fall"), text);
  const [choice] = planChoices("wrist-fall", `management: ${text}`);
  assert.equal(choice.verdict, "wrong");
  assert.match(choice.reason, /follow-up/);
  assert.equal(choice.timing, undefined);
});

test("unknown cases get generic, unjudged options and no verdicts", () => {
  const list = pickList("nope");
  assert.ok(list.medication.length && list.referral.length);
  assert.ok(list.medication.every(o => o.verdict === null));
  assert.deepEqual(planChoices("nope", "Medication: Paracetamol."), []);
});

test("picked lines still feed the debrief rubric", () => {
  const management = addBooking(appendLine("", medicationLine("Paracetamol")), "Radiology (wrist X-ray)", "today");
  const met = scorePlan(planToText({ ...empty, management }), CASE_KEYS["wrist-fall"].planRubric).items.filter(i => i.met).map(i => i.id);
  assert.ok(met.includes("analgesia"));
  assert.ok(met.includes("imaging"));
});

test("exam chart rows name a single limb for a sided exam", () => {
  const turn = (sequence, side, region) => ({ kind: "exam", sequence, side, region, action: "measure_blood_pressure", reply: { text: "Okay." }, finding: "118/76 mmHg" });
  const rows = examChartRows([turn(1, "left", "arms"), turn(2, "right", "legs"), turn(3, "midline", "chest")], []);
  assert.deepEqual(rows.map(row => row.site), ["left arm", "right leg", "midline chest"]);
});

test("referral and follow-up decisions do not block each other", async () => {
  const { addReferral, addFollowUp, bookingEntries, bookingLine } = await import("../src/plan/planExtras.js");
  const referred = addReferral("", "Radiology (wrist X-ray)", "today", "wrist-fall");
  assert.equal(referred, "Referral booked: Radiology (wrist X-ray), today.");
  const sent = [bookingLine("Radiology (wrist X-ray)", "today")];
  const none = addFollowUp(referred, "No follow-up needed", "routine", "wrist-fall", sent);
  assert.match(none, /Follow-up decision: No follow-up needed\./);
  const decidedFirst = addFollowUp("", "No follow-up needed", "routine", "wrist-fall", []);
  assert.match(addReferral(decidedFirst, "Radiology (wrist X-ray)", "today", "wrist-fall"), /Referral booked: Radiology \(wrist X-ray\), today\./);
});

test("the same clinic can take a referral and a later follow-up, but not duplicates", async () => {
  const { addReferral, addFollowUp, bookingEntries, bookingLine } = await import("../src/plan/planExtras.js");
  const referred = addReferral("", "Fracture clinic", "today", "wrist-fall");
  const sent = [bookingLine("Fracture clinic", "today")];
  const both = addFollowUp(referred, "Fracture clinic", "within 6 weeks", "wrist-fall", sent);
  assert.deepEqual(bookingEntries(both, "wrist-fall"), [
    { service: "Fracture clinic", timing: "today" }, { service: "Fracture clinic", timing: "within 6 weeks" },
  ]);
  assert.equal(addFollowUp(both, "Fracture clinic", "within 2 weeks", "wrist-fall", sent), both, "one follow-up per clinic");
  assert.equal(addReferral(both, "Fracture clinic", "within 1 week", "wrist-fall", sent), both, "one referral per service");
  assert.equal(addFollowUp(both, "No follow-up needed", "routine", "wrist-fall", sent), both, "no-follow-up conflicts with a booked follow-up");
  assert.equal(addReferral("", "No follow-up needed", "routine", "wrist-fall"), "", "no-follow-up is not a referral");
});

test("edited management keeps referral identity only for the edited referral", async () => {
  const { reconcileReferrals } = await import("../src/plan/planExtras.js");
  const ref = "Referral booked: Fracture clinic, today.";
  assert.deepEqual(reconcileReferrals(ref, ref + "\nSplint.", [ref]), [ref], "unchanged line stays a referral");
  assert.deepEqual(reconcileReferrals(ref, "", [ref]), [], "a cleared referral is forgotten");
  assert.deepEqual(reconcileReferrals("", "Referral booked: Fracture clinic, today.", []), [], "a new identical follow-up is not a referral");
  assert.deepEqual(reconcileReferrals(ref, "Referral booked: Fracture clinic, routine.", [ref]), ["Referral booked: Fracture clinic, routine."], "a timing edit keeps the referral");
  const both = `${ref}\nReferral booked: Fracture clinic, within 6 weeks.`;
  assert.deepEqual(reconcileReferrals(both, "Referral booked: Fracture clinic, routine.\nReferral booked: Fracture clinic, within 6 weeks.", [ref]),
    ["Referral booked: Fracture clinic, routine."], "the follow-up line is not taken over");
});

test("plan choices keep every booked timing in plan order and score the service once", () => {
  const plan = "Referral booked: Physiotherapy, routine.\nReferral booked: Physiotherapy, within 1 week.";
  const physio = planChoices("ankle-twist", plan).filter(choice => choice.id === "physio");
  assert.equal(physio.length, 1);
  assert.deepEqual(physio[0].timings, ["routine", "within 1 week"]);
  assert.equal(physio[0].timing, "routine");
});

test("a referral edited key by key keeps its identity through partial text", async () => {
  const { reconcileReferrals } = await import("../src/plan/planExtras.js");
  const start = "Referral booked: Radiology (wrist X-ray), today.";
  const states = [start];
  for (let n = 1; n <= "today.".length; n++) states.push(start.slice(0, -n));
  for (const ch of "routine.") states.push(states.at(-1) + ch);
  let lines = [start];
  for (let i = 1; i < states.length; i++) lines = reconcileReferrals(states[i - 1], states[i], lines);
  assert.deepEqual(lines, ["Referral booked: Radiology (wrist X-ray), routine."]);
  assert.deepEqual(reconcileReferrals(start, "", [start]), [], "deleting the whole line still forgets it");
});

test("plan actions record whether each booking was a referral or a follow-up", async () => {
  const { planActions } = await import("../src/plan/planExtras.js");
  const management = "Referral booked: Fracture clinic, today.\nReferral booked: Fracture clinic, within 6 weeks.\nFollow-up decision: No follow-up needed.";
  assert.deepEqual(planActions(management, ["Referral booked: Fracture clinic, today."], "wrist-fall"), [
    { kind: "referral", service: "Fracture clinic", timing: "today" },
    { kind: "follow-up", service: "Fracture clinic", timing: "within 6 weeks" },
    { kind: "follow-up-decision", service: "No follow-up needed", timing: null },
  ]);
  assert.deepEqual(planActions("", [], "wrist-fall"), []);
});
