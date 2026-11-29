import assert from "node:assert/strict";
import { test } from "node:test";
import { answerStudent } from "../server/patient/cases.js";
import { scoreTrust, validTrustInput } from "../server/trust/index.js";
import { groundedModelRating, mockTrustScore, TrustSession, trustChange } from "../shared/trust.js";
import { PatientPlayback, heardFacts } from "../src/voice/patientPlayback.js";

const concern = "I'm worried about missing my bakery shift.";
const acknowledgment = "You're worried about missing your bakery shift. Did I get that right?";
const blaming = "Why didn’t you come in yesterday?";
const input = (text, previousPatientText = "", patientReply = "Yes.", extra = {}) =>
  ({ exchangeId: "x", text, previousPatientText, patientReply, ...extra });

test("paired offline rubric gives specific acknowledgment a small gain and feedback-only events zero", () => {
  for (const [exchange, delta, flag] of [
    [input(acknowledgment, concern), 3, "specific_acknowledgment"],
    [input(acknowledgment, "Yesterday.", "Yes.", {history:[input("What worries you?", "", concern)]}), 3, "specific_acknowledgment"],
    [input("Your bakery shift is tomorrow, is that right?", concern), 0, null],
    [input("I'm so sorry.", concern), 0, null],
    [input("Is that right?", concern), 0, null],
    [input("When did the pain start?", concern), 0, "concern_skipped"],
    [input("Could you tell me how many tablets?", concern), 0, "quantity_followup"],
    [input("By syncope I mean fainting.", "What does that term mean?"), 0, "explained_jargon"],
    [input("When was it?", "What do you mean by syncope?"), 0, "ignored_confusion"],
    [input("Where exactly does your wrist hurt?", "I don't know what it is. I just know it hurts."), 0, null],
    [input(blaming), 0, "possible_blame"],
    [input("Right.", "", "Go on.", {voiceOverlap:true}), 0, "backchannel"],
    [input("Where was it?", "", "Yesterday.", {voiceOverlap:true}), 0, "overlap"],
    [input("Where was it?", "", "Let me finish.", {voiceOverlap:true}), 0, "cut_off_thought"],
  ]) {
    const score = mockTrustScore(exchange);
    assert.deepEqual([score.delta, score.feedbackFlag], [delta, flag], exchange.text);
    assert.equal(score.exchangeId, "x");
    assert.equal(score.source, "mock");
    assert.equal(score.feedbackExchangeId, flag ? "x" : null);
  }
  assert.ok(mockTrustScore(input(blaming)).reason.includes(blaming));
  assert.equal(trustChange(99, mockTrustScore(input(acknowledgment, concern))).trustAfter, 100);
});

test("direct conduct changes trust without requiring the patient to protest", () => {
  for (const [text, delta, flag] of [
    ["Stop complaining. Where does it hurt?", -5, "disrespect"],
    ["Would you go out with me?", -5, "unprofessional"],
    ["What is the capital city of Spain?", -5, "off_topic"],
    ["Take your time.", 3, "rapport"],
    ["I'm sorry I was rude.", 3, "repair"],
    ["Could I have your phone number to follow up?", 0, null],
    ["Did somebody tell you 'stop complaining'?", 0, null],
    ["Did somebody tell you ‘you’re faking it’?", 0, null],
    ["Where exactly does it hurt?", 0, null],
  ]) {
    const score = mockTrustScore(input(text));
    assert.deepEqual([score.delta, score.feedbackFlag], [delta, flag], text);
  }
  const history = [input("Take your time.", "", "Thanks.", { exchangeId: "earlier" })];
  assert.equal(mockTrustScore(input("Take your time. When did it start?", "", "Yesterday.", { history })).delta, 0);
});

test("deductions require an affirmative causal link and a real voice event for interruption", () => {
  const falseLink = "I do not feel blamed. I do not want to talk about it because I am in pain.";
  const genuine = "I do not want to talk because you blamed me.";
  const negative = (exchange, kind) => ({
    ...mockTrustScore(exchange), delta: -5, feedbackFlag: "reluctance_after_" + kind, feedbackExchangeId: exchange.exchangeId,
    patientQuote: exchange.patientReply, studentQuote: exchange.text,
  });
  for (const [exchange, kind, shouldDeduct] of [
    [input(blaming, "", falseLink), "blame", false],
    [input(blaming, "", "I do not want to talk because my boss blamed me."), "blame", false],
    [input(blaming, "", "I don't feel comfortable sharing that with anyone."), "blame", false],
    [input(blaming, "", genuine), "blame", true],
    [input("Where exactly?", "", "I don't want to talk because you cut me off."), "interruption", false],
    [input("Mm-hm.", "", "I don't want to talk because you cut me off.", {voiceOverlap:true}), "interruption", false],
    [input("Where exactly?", "", "I don't want to talk because you cut me off.", {voiceOverlap:true}), "interruption", true],
  ]) {
    assert.equal(mockTrustScore(exchange).delta, shouldDeduct ? -5 : 0);
    assert.equal(groundedModelRating(exchange, negative(exchange, kind))?.delta ?? 0, shouldDeduct ? -5 : 0);
  }
});

test("delayed feedback refers back to the original wording and is charged only once", () => {
  const original = input(blaming, "", "It was last night.", {exchangeId:"original"});
  const current = input("Would you like to tell me more?", "", "Because you blamed me, I do not want to share anything else.", {history:[original]});
  const delayed = mockTrustScore(current);
  assert.deepEqual([delayed.delta, delayed.exchangeId, delayed.feedbackExchangeId], [-5,"x","original"]);
  assert.ok(delayed.reason.includes(blaming));
  const next = {...current, exchangeId:"next", history:[original,{...current,delta:-5,feedbackExchangeId:"original"}]};
  assert.equal(mockTrustScore(next).delta, 0);
  assert.equal(groundedModelRating(next, { ...delayed, exchangeId:"next", studentQuote:blaming, patientQuote:next.patientReply }), null);
});

test("out-of-order transcripts and slow scoring preserve each disclosure snapshot and apply once", async () => {
  let release;
  const log = [], requests = [];
  const session = new TrustSession(async exchange => {
    requests.push(exchange);
    if (exchange.exchangeId === "first") await new Promise(resolve => { release = resolve; });
    return mockTrustScore(exchange);
  }, e => log.push(e));
  session.start("first", 1, concern);
  session.start("second", 2, "Yes.");
  await session.student("second", "When did it start?");
  await session.patient("second", "Yesterday.");
  await session.patient("first", "Yes.");
  const pending = session.student("first", acknowledgment);
  assert.equal(session.score, 50);
  assert.equal(session.start("first", 1, concern), false);
  release();
  await pending;
  await session.student("second", "duplicate");
  await session.patient("first", "duplicate");
  assert.equal(session.start("first", 1, concern), false);
  assert.deepEqual(log.map(e => [e.turn,e.trustAtDisclosure,e.trustBefore,e.trustAfter]), [[1,50,50,53],[2,50,53,53]]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].history[0].patientReply, "Yes.");
  session.close();
  assert.equal(log.length, 2);
});

test("end interview settles completed student text once and fences a late model result", async () => {
  const log = [];
  let release;
  const session = new TrustSession(() => new Promise(resolve => { release = resolve; }), e => log.push(e));
  session.start("x",1,concern);
  await session.student("x", acknowledgment);
  const pending = session.patient("x","Yes.");
  session.close();
  release({ ...mockTrustScore(input(acknowledgment,concern)), source:"model" });
  await pending;
  assert.deepEqual(log.map(e => [e.exchangeId,e.trustAfter,e.trustSource]), [["x",53,"mock"]]);
});

test("an unavailable scorer falls back on the same paired exchange and a new session starts at 50", async () => {
  const log = [];
  const session = new TrustSession(async () => { throw Error("offline"); }, e => log.push(e));
  session.start("x", 1, concern);
  await session.student("x", acknowledgment);
  await session.patient("x", "Yes.");
  assert.deepEqual(log.map(e => [e.text,e.trustAfter,e.trustSource]), [[acknowledgment,53,"mock"]]);
  const next = new TrustSession(mockTrustScore, () => {});
  assert.equal(next.score, 50);
  assert.equal(next.start("x", 1, ""), true);
});

test("playback confirms matched approved text only after draining; mixed-input latency stays with its origin", () => {
  const deliveries = [], latencies = [];
  const approvals = [{text:"I am worried about work.", ids:["concern"]}, {text:"I live alone.", ids:["household"]}];
  const playback = new PatientPlayback((ctx,text,delivery) =>
    deliveries.push([ctx.turn,text,delivery,heardFacts(text,approvals,delivery)]), l => latencies.push(l));
  const voice = {turn:1,inputOrigin:"voice",stoppedAt:100,trust:50,approvals};
  const typed = {turn:2,inputOrigin:"typed",stoppedAt:200,trust:50,approvals};
  playback.begin("one",voice);
  playback.begin("two",typed);
  playback.started("one",175);
  playback.transcript("one","item1","I am worried about work.");
  playback.done("one","completed",true);
  assert.equal(deliveries.length,0);
  playback.ended("one","cut_off");
  playback.ended("one","played");
  playback.started("two",250);
  playback.transcript("two","item2","I live alone.");
  playback.done("two","completed",true);
  playback.ended("two","played");
  playback.begin("continuation",typed);
  playback.started("continuation",500);
  playback.close();
  assert.deepEqual(deliveries.map(([turn,,delivery,ids]) => [turn,delivery,ids]), [[1,"cut_off",[]],[2,"played",["household"]],[2,"cut_off",[]]]);
  assert.deepEqual(latencies, [{turn:1,ms:75,inputOrigin:"voice"},{turn:2,ms:50,inputOrigin:"typed"}]);
});

test("configured model receives paired context and unsupported model output falls back", async t => {
  const key = process.env.OPENAI_API_KEY, model = process.env.TRUST_MODEL;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key;
    if (model === undefined) delete process.env.TRUST_MODEL; else process.env.TRUST_MODEL = model;
  });
  const exchange = input(acknowledgment, concern);
  delete process.env.OPENAI_API_KEY;
  assert.deepEqual(await scoreTrust(exchange), mockTrustScore(exchange));
  assert.ok(validTrustInput(exchange));
  assert.equal(validTrustInput({...exchange,voiceOverlap:"true"}), false);
  assert.equal(validTrustInput({...exchange,patientReply:undefined}), false);
  process.env.OPENAI_API_KEY = "test";
  process.env.TRUST_MODEL = "test-model";
  let result = {...mockTrustScore(exchange), studentQuote:acknowledgment, patientQuote:concern};
  const request = t.mock.method(globalThis,"fetch",async (_url,init) => {
    const body = JSON.parse(init.body);
    assert.deepEqual(JSON.parse(body.messages[1].content), exchange);
    assert.equal(body.model,"test-model");
    return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  });
  assert.equal((await scoreTrust(exchange)).source,"model");
  result = {...result, exchangeId:"wrong"};
  assert.equal((await scoreTrust(exchange)).source,"mock");
  request.mock.mockImplementation(async () => new Response(null,{status:429}));
  assert.equal((await scoreTrust(exchange)).source,"mock");
});

test("case tool passes the score from the start of the turn and reports only returned fact ids", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({
    reply: { text: "I worry about work." }, facts_revealed: ["concern"],
  }));
  const session = "f7d1f554-6e6f-4af4-8c42-670d52f2405f";
  assert.deepEqual(await answerStudent(session, "What worries you?", 55), {
    text: "I worry about work.", factsRevealed: ["concern"],
  });
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body), { text: "What worries you?", trust_score: 55 });
  assert.ok((await answerStudent(session, "What worries you?", -1)).error);
  assert.equal(request.mock.callCount(), 1);
});

test("a server-identified personal advance costs trust even after a neutral redirect", async () => {
  const events = [];
  const session = new TrustSession(mockTrustScore, event => events.push(event));
  session.start("advance", 1, "Hello.", false, "go on a date");
  await session.student("advance", "Want to go on a date?");
  await session.patient("advance", "Could we focus on the appointment?");
  assert.equal(session.score, 45);
  assert.equal(events[0].feedbackFlag, "unprofessional_conduct");
  assert.equal(session.start("advance", 1, "Hello."), false);
  session.start("clinical", 2, "", false, "unrelated fabricated quote");
  await session.student("clinical", "When did this start?");
  await session.patient("clinical", "Yesterday.");
  assert.equal(session.score, 45);

  session.start("recognized", 3, "", false, "go out with me");
  await session.student("recognized", "Would you go out with me?");
  await session.patient("recognized", "Please keep this professional.");
  assert.equal(session.score, 40);
  assert.equal(events[2].feedbackFlag, "unprofessional");
});
