import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { authoredSpeech, createSpeechCache, readMonoPcm, withoutLeadingSilence } from "../server/patient/speechCache.js";
import { monoPcmWav } from "../server/patient/wav.js";
import { patientVoice, speechProsody } from "../shared/patient-voice.js";

const RATE = 24000;
const quiet = { info() {}, warn() {} };
// A fake synthesizer: 0.1 s of silence, then one sample per character with value 1000 + the line's length,
// then 0.2 s of silence, like Kokoro's padding.
const PAD = { before: 0.1 * RATE, after: 0.2 * RATE };
const fakeSpeech = calls => async (text, voice, affect) => {
  calls.push({ text, voice, affect });
  if (text === "Broken.") throw new Error("synthesis failed");
  const samples = new Int16Array(PAD.before + text.length + PAD.after);
  samples.fill(1000 + text.length, PAD.before, PAD.before + text.length);
  return monoPcmWav(Buffer.from(samples.buffer), RATE);
};
const lines = texts => texts.map(text => ({ voice: "af_heart", affect: "neutral", text }));
const samples = wav => {
  const { pcm } = readMonoPcm(wav);
  return Array.from(new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength)));
};

test("authored lines are recorded once and a reply is assembled from them", async () => {
  const directory = mkdtempSync(join(tmpdir(), "speech-"));
  const calls = [];
  const cache = createSpeechCache({ directory, log: quiet });
  await cache.prepare(lines(["Like I said,", "It's my right wrist.", "Mm-hm.", "Mm-hm. I'm listening.", "Broken."]), fakeSpeech(calls));
  assert.equal(calls.length, 5);
  assert.deepEqual(cache.status(), { recorded: 4, known: 5, preparing: false });

  const reply = cache.compose("af_heart", "neutral", "Like I said, it's my right wrist. Mm-hm.");
  const audio = samples(reply);
  // Each line keeps 0.03 s before and 0.06 s after its speech, then a comma or sentence pause follows.
  const line = length => Math.round(RATE * 0.03) + length + Math.round(RATE * 0.06);
  const comma = Math.round(RATE * 0.1);
  const sentence = Math.round(RATE * 0.26);
  assert.equal(audio.length, line(12) + comma + line(20) + sentence + line(6));
  const first = Math.round(RATE * 0.03);
  assert.deepEqual(audio.slice(0, first), new Array(first).fill(0));
  assert.deepEqual(audio.slice(first, first + 12), new Array(12).fill(1012));
  const second = line(12) + comma + first;
  assert.deepEqual(audio.slice(second, second + 20), new Array(20).fill(1020));
  // The longer recorded line wins over a shorter one plus an unrecorded remainder.
  assert.equal(samples(cache.compose("af_heart", "neutral", "Mm-hm. I'm listening.")).length, line(21));

  // A second run reuses the files on disk.
  const again = [];
  const restarted = createSpeechCache({ directory, log: quiet });
  await restarted.prepare(lines(["Mm-hm.", "It's my right wrist."]), fakeSpeech(again));
  assert.equal(again.length, 0);
  assert.ok(restarted.compose("af_heart", "neutral", "It's my right wrist. Mm-hm."));
});

test("a reply with an unrecorded part, another voice or another affect is synthesized live", async () => {
  const cache = createSpeechCache({ directory: mkdtempSync(join(tmpdir(), "speech-")), log: quiet });
  await cache.prepare(lines(["Mm-hm.", "Ow, right there."]), fakeSpeech([]));
  assert.equal(cache.compose("af_heart", "neutral", "Mm-hm. Something new."), null);
  assert.equal(cache.compose("af_heart", "neutral", "Mm-hm.Mm-hm."), null);
  assert.equal(cache.compose("am_michael", "neutral", "Mm-hm."), null);
  assert.equal(cache.compose("af_heart", "distressed", "Ow, right there."), null);
  assert.equal(cache.compose("af_heart", "neutral", ""), null);
});

test("local recordings are reused only for the same voice and delivery settings", async () => {
  const directory = mkdtempSync(join(tmpdir(), "speech-"));
  const nora = patientVoice("wrist-fall");
  const prosody = speechProsody(nora, "neutral");
  const entries = lines(["Hello."]);
  const cache = createSpeechCache({ directory, log: quiet });
  await cache.prepare(entries, fakeSpeech([]));
  assert.equal(cache.compose(nora.kokoro, "neutral", "Hello.", prosody), null);
  await cache.prepare(entries.map(line => ({ ...line, prosody })), fakeSpeech([]));
  assert.ok(cache.compose(nora.kokoro, "neutral", "Hello.", prosody));
});

test("preparation waits while a reply is synthesized live and serves the started patient first", async () => {
  const cache = createSpeechCache({ directory: mkdtempSync(join(tmpdir(), "speech-")), log: quiet });
  const calls = [];
  let release;
  const reply = cache.live(() => new Promise(resolve => { release = resolve; }));
  const prepared = cache.prepare([
    { voice: "am_michael", affect: "neutral", text: "Hello." }, { voice: "af_bella", affect: "neutral", text: "Hi!" },
  ], fakeSpeech(calls));
  cache.prioritize("af_bella");
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(calls.length, 0);
  release("live audio");
  assert.equal(await reply, "live audio");
  await prepared;
  assert.deepEqual(calls.map(call => call.voice), ["af_bella", "am_michael"]);
});

test("live speech starts without Kokoro's leading silence", () => {
  const wav = withoutLeadingSilence(monoPcmWav(Buffer.from(Int16Array.from(
    [0, 0, 0, ...new Array(RATE).fill(0), 5000, -5000, 5000, ...new Array(RATE).fill(0)]).buffer), RATE));
  const audio = samples(wav);
  assert.equal(audio.length, Math.round(RATE * 0.03) + 3 + Math.round(RATE * 0.06));
  assert.equal(audio[Math.round(RATE * 0.03)], 5000);
});

test("the authored inventory covers every case reply, exam reaction and plan line", async () => {
  const inventory = await authoredSpeech();
  const texts = new Set(inventory.map(line => `${line.caseId}|${line.affect}|${line.text}`));
  for (const expected of [
    "wrist-fall|neutral|Hello.", "wrist-fall|open|Hello.", "wrist-fall|neutral|No allergies that I know of.",
    "wrist-fall|open|Like I said,", "ankle-twist|neutral|Very graceful, I know.", "shoulder-overhead|open|It's probably nothing much.",
    "wrist-fall|neutral|About a seven.", "ankle-twist|neutral|I felt you pressing on my left ankle.",
  ]) assert.ok(texts.has(expected), expected);
  assert.ok(inventory.filter(line => line.caseId === "wrist-fall").length > 100);
  assert.ok(inventory.some(line => line.caseId === "wrist-fall-maya" && line.affect === "distressed" && line.text.includes("ease up")));
  // An exam reaction is recorded once, in the affect the live route gives it.
  const ow = [...texts].filter(text => text.endsWith("|Ow, right there."));
  assert.equal(ow.length, 1);
  assert.ok(["wince", "distressed"].includes(ow[0].split("|")[1]), ow[0]);
});

test("the voice server records in a separate process and learns each finished line", async () => {
  const directory = mkdtempSync(join(tmpdir(), "speech-"));
  const worker = join(directory, "fake-worker.mjs");
  // A stand-in worker with the real recording loop and the fake synthesizer used above.
  writeFileSync(worker, `
    import { recordLines } from ${JSON.stringify(new URL("../server/patient/speechCache.js", import.meta.url).href)};
    import { monoPcmWav } from ${JSON.stringify(new URL("../server/patient/wav.js", import.meta.url).href)};
    let paused = false;
    process.on("message", async message => {
      if ("pause" in message) paused = message.pause;
      if (!message.entries) return;
      const finished = await recordLines({ directory: message.directory, queue: [...message.entries], paused: () => paused,
        synthesize: async text => monoPcmWav(Buffer.from(Int16Array.from({ length: 2400 }, () => 3000).buffer), ${RATE}),
        onRecorded: recorded => process.send({ recorded }) });
      process.send({ finished }, () => process.exit(0));
    });
  `);
  const cache = createSpeechCache({ directory, log: quiet });
  cache.prepareInWorker(lines(["Hello.", "Mm-hm."]), worker);
  assert.equal(cache.status().preparing, true);
  for (let i = 0; i < 100 && cache.status().preparing; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(cache.status(), { recorded: 2, known: 2, preparing: false });
  assert.ok(cache.compose("af_heart", "neutral", "Hello. Mm-hm."));
});

test("a reply plays only from lines recorded in its own affect, with that affect's beat between sentences", async () => {
  const cache = createSpeechCache({ directory: mkdtempSync(join(tmpdir(), "speech-")), log: quiet });
  const calls = [];
  await cache.prepare(["Mm-hm.", "Okay."].map(text => ({ voice: "af_heart", affect: "open", text })), fakeSpeech(calls));
  assert.deepEqual(calls.map(call => call.affect), ["open", "open"]);
  const line = length => Math.round(RATE * 0.03) + length + Math.round(RATE * 0.06);
  // The open affect adds 65 ms to the usual sentence pause (shared/patient-affect.js).
  assert.equal(samples(cache.compose("af_heart", "open", "Mm-hm. Okay.")).length,
    line(6) + Math.round(RATE * (0.26 + 0.065)) + line(5));
  assert.equal(cache.compose("af_heart", "neutral", "Mm-hm. Okay."), null);
  assert.equal(cache.compose("af_heart", "guarded", "Mm-hm."), null);
});
