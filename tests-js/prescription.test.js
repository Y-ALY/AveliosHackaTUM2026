import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { reviewPrescription, validPrescriptionInput } from "../server/prescription/index.js";

const input = { caseId: "wrist-fall", prescription: "Paracetamol 2 g by mouth as standard tablets every 6 hours" };
const classification = { optionId: "paracetamol", drugQuote: "Paracetamol", doseQuote: "2 g", doseFinding: "single", riskFinding: "history_needed", historyQuote: "" };
const completion = result => Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });

test("prescription endpoint accepts only a bounded proposal and an authored case ID", () => {
  assert.equal(validPrescriptionInput(input), true);
  for (const invalid of [null, {}, { ...input, caseId: "../wrist-fall" }, { ...input, prescription: " " }, { ...input, prescription: "x".repeat(1001) }, { ...input, history: {} }, { ...input, model: "custom" }]) {
    assert.equal(validPrescriptionInput(invalid), false);
  }
});

test("without a server key the review is unavailable and no network request is made", async t => {
  const old = process.env.OPENAI_API_KEY;
  t.after(() => { if (old === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old; });
  delete process.env.OPENAI_API_KEY;
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  assert.equal((await reviewPrescription(input)).status, "unavailable");
  assert.equal(fetch.mock.callCount(), 0);
});

test("review compares student input to server-side case facts and only returns public coaching", async t => {
  const old = process.env.OPENAI_API_KEY;
  t.after(() => { if (old === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old; });
  process.env.OPENAI_API_KEY = "test-only";
  const fetch = t.mock.method(globalThis, "fetch", async (_url, init) => {
    const context = JSON.parse(JSON.parse(init.body).messages[0].content.split("\n").at(-1));
    if (context.caseId === "wrist-fall") return completion({ ...classification, riskFinding: "prior_exposure", historyQuote: context.riskEvidence[0].historyQuote });
    return completion(classification);
  });
  for (const caseId of ["wrist-fall", "ankle-twist", "shoulder-overhead"]) {
    const record = JSON.parse(await readFile(new URL(`../backend/cases/${caseId}/v1.json`, import.meta.url)));
    const reply = await reviewPrescription({ ...input, caseId });
    const [url, init] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer test-only");
    assert.ok(init.signal instanceof AbortSignal);
    const body = JSON.parse(init.body);
    assert.equal(body.model, process.env.TRUST_MODEL || "gpt-4o-mini");
    assert.equal(body.response_format.json_schema.strict, true);
    assert.deepEqual(JSON.parse(body.messages[1].content), { prescription: input.prescription });
    for (const fact of [record.history.medications, record.history.allergies, record.history.background, record.instructor_diagnosis]) {
      assert.ok(body.messages[0].content.includes(fact), caseId);
      assert.ok(!JSON.stringify(reply).includes(fact), caseId);
    }
    assert.equal(reply.status, "reviewed");
    assert.match(reply.drug, /Paracetamol/);
    assert.match(reply.dose, /“2 g”.*exceeds/);
    assert.match(reply.contraindications, /liver or kidney/);
    if (caseId === "wrist-fall") {
      assert.match(reply.contraindications, /last dose/);
      assert.ok(!JSON.stringify(reply).includes("last night"));
    } else assert.match(reply.contraindications, /Confirm the allergy and medication history/);
    assert.match(reply.priorMedication, /earlier doses/);
    assert.equal(reply.reference, "https://www.nhs.uk/medicines/paracetamol-for-adults/");
  }

  const sam = JSON.parse(await readFile(new URL("../backend/cases/shoulder-overhead/v1.json", import.meta.url)));
  const samPrior = sam.history.medications.split(". ")[0];
  fetch.mock.mockImplementation(() => completion({ optionId: "unlisted", drugQuote: "naproxen", doseQuote: "", doseFinding: "missing", riskFinding: "possible_interaction", historyQuote: samPrior }));
  const interaction = await reviewPrescription({ caseId: "shoulder-overhead", prescription: "Consider naproxen" });
  assert.match(interaction.contraindications, /overlap another NSAID/);
  assert.equal(interaction.reference, "https://www.nhs.uk/medicines/ibuprofen-for-adults/");
  assert.ok(!JSON.stringify(interaction).includes(samPrior));
  assert.equal((await reviewPrescription({ caseId: "ankle-twist", prescription: "Consider naproxen" })).status, "unavailable");

  for (const providerResult of [
    () => Response.json({}, { status: 429 }), () => { throw new Error("timeout"); },
    () => Response.json({ choices: [{ message: { content: "{bad" } }] }),
    () => completion({ ...classification, drugQuote: "ibuprofen" }),
    () => completion({ ...classification, doseQuote: "999 g" }),
    () => completion({ ...classification, doseFinding: "take this instead" }),
    () => completion({ ...classification, riskFinding: "prior_exposure", historyQuote: "I took four tablets." }),
    () => completion({ ...classification, riskFinding: "contraindication", historyQuote: "None that I know of." }),
  ]) {
    fetch.mock.mockImplementation(providerResult);
    assert.equal((await reviewPrescription(input)).status, "unavailable");
  }
});
