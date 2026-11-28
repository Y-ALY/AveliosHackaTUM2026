import { test } from "node:test";
import assert from "node:assert/strict";
import { addBooking, bookingsIn, planEvent, planReactions, planToText, PLAN_REACTIONS } from "../src/plan/planExtras.js";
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

test("empty plan gets no reaction", () => {
  assert.deepEqual(planReactions("wrist-fall", empty), []);
});

test("wrist: reacts to imaging and splint, then asks about the shift if work is not addressed", () => {
  const lines = planReactions("wrist-fall", { ...empty, investigations: "Wrist X-ray", management: "Thumb spica splint" });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /X-ray/);
  assert.match(lines[1], /trays/);
  assert.equal(lines[2], PLAN_REACTIONS["wrist-fall"].concern.missing);
});

test("concern line flips once the plan addresses it", () => {
  const lines = planReactions("ankle-twist", { ...empty, management: "Ice, elevate. Fine to play the show Saturday if pain allows." });
  assert.equal(lines.at(-1), PLAN_REACTIONS["ankle-twist"].concern.addressed);
});

test("at most three rule lines plus the concern", () => {
  const plan = { ...empty, management: "Physiotherapy exercises, avoid overhead work, injection later, ultrasound, ibuprofen" };
  assert.equal(planReactions("shoulder-overhead", plan).length, 4);
});

test("every backend case has authored reactions", () => {
  for (const id of Object.keys(CASE_KEYS).filter(id => CASE_KEYS[id].kind === "backend")) {
    assert.ok(PLAN_REACTIONS[id], `missing reactions for ${id}`);
  }
});

test("unknown case gets a neutral line", () => {
  assert.equal(planReactions("nope", { ...empty, summary: "x" }).length, 1);
});

test("planEvent is a doctor action with the filled sections only", () => {
  const event = planEvent({ ...empty, differential: "Ankle sprain", management: "RICE\nphysio" });
  assert.match(event, /^\[Doctor action: /);
  assert.match(event, /Working diagnosis: Ankle sprain \| Management: RICE physio/);
  assert.doesNotMatch(event, /Summary:/);
});
