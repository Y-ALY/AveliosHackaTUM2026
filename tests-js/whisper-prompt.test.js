import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { transcribeWhisper } from "../server/patient/localVoice.js";
import { whisperPrompt } from "../server/patient/live.js";
import { monoPcmWav } from "../server/patient/wav.js";

test("Whisper.cpp receives the interview vocabulary as its prompt", async t => {
  const directory = mkdtempSync(join(tmpdir(), "whisper-"));
  const binary = join(directory, "whisper-cli");
  const argsFile = join(directory, "args.json");
  // A stand-in for whisper-cli that records its arguments and writes a transcript.
  writeFileSync(binary, `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args));
fs.writeFileSync(args[args.indexOf("-of") + 1] + ".txt", " On a scale of 0 to 10, how bad is it? \\n");
`);
  chmodSync(binary, 0o755);
  writeFileSync(join(directory, "model.bin"), "model");
  const previous = { bin: process.env.WHISPER_BIN, model: process.env.WHISPER_MODEL };
  process.env.WHISPER_BIN = binary;
  process.env.WHISPER_MODEL = join(directory, "model.bin");
  t.after(() => {
    for (const [key, value] of [["WHISPER_BIN", previous.bin], ["WHISPER_MODEL", previous.model]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const speech = Int16Array.from({ length: 16000 }, (_, i) => Math.round(4000 * Math.sin(i / 5)));
  const audio = monoPcmWav(Buffer.from(speech.buffer), 16000);
  const prompt = whisperPrompt({ caseId: "wrist-fall", patientName: "Nora Weber" });
  assert.match(prompt, /^A medical student is talking with Nora about wrist pain: /);
  assert.equal(await transcribeWhisper(audio, new AbortController().signal, prompt), "On a scale of 0 to 10, how bad is it?");
  const args = JSON.parse(readFileSync(argsFile, "utf8"));
  assert.equal(args[args.indexOf("--prompt") + 1], prompt);
  await transcribeWhisper(audio, new AbortController().signal);
  assert.ok(!JSON.parse(readFileSync(argsFile, "utf8")).includes("--prompt"));
});
