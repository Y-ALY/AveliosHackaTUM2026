// Rebuild wrist-fall-fixture.json from wrist-fall-session.json.
// Run from the repository root: node src/debrief/fixtures/build_wrist_log.mjs
// Patient and student text come from the real backend session. Trust values are computed by the
// offline mock rubric in shared/trust.js (no model call), so every trust reason is real rubric output.
import { readFile, writeFile } from "node:fs/promises";
import { INITIAL_TRUST, mockTrustScore, trustChange } from "../../../shared/trust.js";

const here = new URL(".", import.meta.url);
const session = JSON.parse(await readFile(new URL("wrist-fall-session.json", here), "utf8"));
const START = Date.UTC(2026, 10, 28, 9, 0, 0);
let t = START;
let trust = INITIAL_TRUST;
let turn = 0;
const log = [{ turn, speaker: "patient", text: session.opening.text, t }];
for (const item of session.history) {
  turn += 1;
  if (item.kind === "dialogue") {
    t += 9000;
    const change = trustChange(trust, mockTrustScore(item.student_text));
    trust = change.trustAfter;
    log.push({ turn, speaker: "student", text: item.student_text, ...change, t });
    t += 4000;
    log.push({ turn, speaker: "patient", text: item.reply.text, factsRevealed: item.facts_revealed, t });
  } else {
    t += 12000;
    const what = item.maneuver ? `asks for active ${item.maneuver.replace("_", " ")}` : `palpates the ${item.side} ${item.region}`;
    log.push({ turn, speaker: "system", text: `[Doctor action: ${what}]`, t });
    t += 1500;
    log.push({ turn, speaker: "patient", text: item.reply.text, t });
  }
}
const fixture = {
  personaId: session.case.id,
  provenance: "Patient replies and exam reactions: real FastAPI output (generate_wrist_session.py). Trust: offline mock rubric from shared/trust.js. Notes and plan: authored sample text.",
  notes: [
    "29F, R wrist pain after FOOSH on wet steps yesterday evening.",
    "Pain thumb side, worse bending back + gripping.",
    "Struggled with door key. Worried about bakery shift.",
    "O/E: snuffbox tender (7/10), pain on active extension.",
  ].join("\n"),
  plan: [
    "Impression: suspected scaphoid fracture after a fall on the outstretched hand.",
    "Wrist X-ray with scaphoid views today.",
    "Splint in a thumb spica and give simple analgesia.",
    "Review in clinic.",
  ].join("\n"),
  log,
};
await writeFile(new URL("wrist-fall-fixture.json", here), JSON.stringify(fixture, null, 2) + "\n");
console.log(`wrote ${log.length} log events, final trust ${trust}`);
