import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { transcribeWhisper } from "../server/patient/localVoice.js";
import { whisperPrompt } from "../server/patient/live.js";
import { monoPcmWav } from "../server/patient/wav.js";

test("Whisper.cpp receives the interview vocabulary as its prompt", async t => {
  const directory = mkdtempSync(join(tmpdir(), "whisper-"));
  const previous = { bin: process.env.WHISPER_BIN, model: process.env.WHISPER_MODEL };
  process.env.WHISPER_BIN = process.execPath;
  process.env.WHISPER_MODEL = join(directory, "model.bin");
  writeFileSync(process.env.WHISPER_MODEL, "model");
  t.after(() => {
    for (const [key, value] of [["WHISPER_BIN", previous.bin], ["WHISPER_MODEL", previous.model]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  const runWhisper = t.mock.fn(async (binary, args) => {
    assert.equal(binary, process.execPath);
    writeFileSync(`${args[args.indexOf("-of") + 1]}.txt`, " On a scale of 0 to 10, how bad is it? \n");
  });
  const speech = Int16Array.from({ length: 16000 }, (_, i) => Math.round(4000 * Math.sin(i / 5)));
  const audio = monoPcmWav(Buffer.from(speech.buffer), 16000);
  const prompt = whisperPrompt({ caseId: "wrist-fall", patientName: "Nora Weber" });
  assert.match(prompt, /^A medical student is talking with Nora about wrist pain: /);
  assert.equal(await transcribeWhisper(audio, new AbortController().signal, prompt, runWhisper), "On a scale of 0 to 10, how bad is it?");
  const args = runWhisper.mock.calls[0].arguments[1];
  assert.equal(args[args.indexOf("--prompt") + 1], prompt);
  await transcribeWhisper(audio, new AbortController().signal, undefined, runWhisper);
  assert.ok(!runWhisper.mock.calls[1].arguments[1].includes("--prompt"));
});
