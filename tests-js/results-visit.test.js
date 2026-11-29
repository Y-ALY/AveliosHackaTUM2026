import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULTS_VISITS, checklist, react } from "../src/debrief/resultsVisit.js";

const nora = RESULTS_VISITS["wrist-fall"];

test("bad news without a warning shot shocks the patient", () => {
  const reaction = react(nora, ["Your wrist is broken."]);
  assert.equal(reaction.key, "blunt");
  assert.equal(reaction.affect, "distressed");
});

test("a warning shot first, then the news in plain words, lands better", () => {
  const messages = ["I'm afraid I have some difficult news about your X-ray."];
  assert.equal(react(nora, messages).key, "warned");
  messages.push("It shows a small crack in one of the bones at the base of your thumb, so it is broken.");
  assert.equal(react(nora, messages).key, "news");
});

test("an unexplained medical term confuses the patient", () => {
  assert.equal(react(nora, ["Unfortunately you have a scaphoid fracture."]).key, "jargon");
  // Explained in plain words, the same term is fine.
  assert.equal(react(nora, ["I'm afraid it's broken: the scaphoid, a small bone by your thumb."]).key, "news");
});

test("after the news the patient responds to empathy, the plan and a check of understanding", () => {
  const messages = ["Unfortunately the X-ray shows your wrist is broken, a small crack near the thumb."];
  messages.push("I can see this is a lot to take in.");
  assert.equal(react(nora, messages).key, "empathy");
  messages.push("You'll need a splint for about six weeks and we'll see you in the fracture clinic.");
  assert.equal(react(nora, messages).key, "nextSteps");
  messages.push("Does that make sense? What questions do you have?");
  assert.equal(react(nora, messages).key, "check");
});

test("the checklist scores every SPIKES step the student covered", () => {
  const good = [
    "What have you been told so far about your wrist?",
    "I'm afraid the X-ray shows a small crack in a bone by your thumb. It's broken.",
    "I can see that's hard news, especially with work.",
    "You'll need a splint for about six weeks.",
    "Does that make sense?",
  ];
  assert.deepEqual(checklist(nora, good).score, 7);
  const blunt = checklist(nora, ["You have a scaphoid fracture."]);
  assert.deepEqual(blunt.items.filter(item => !item.done).map(item => item.id),
    ["warning", "invite", "plain", "empathy", "nextSteps", "check"]);
});

test("good news is not counted as blunt", () => {
  const lena = RESULTS_VISITS["ankle-twist"];
  assert.equal(react(lena, ["Good news: nothing is broken, it's a sprain."]).key, "news");
  assert.equal(checklist(lena, ["Good news, nothing is broken."]).items.find(item => item.id === "warning").done, true);
});
