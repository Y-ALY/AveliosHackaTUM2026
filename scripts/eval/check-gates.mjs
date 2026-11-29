import assert from 'node:assert/strict';
import { loadPatients, startPatient } from './patients.mjs';
import { audit } from './metrics.mjs';
import { INITIAL_TRUST } from '../../shared/trust.js';
import { requireOfflineCaseService } from './offline.mjs';

// Boundary probes deliberately supply controlled scores independently of the student campaign.
const questions = { concern: 'What worries you?', household: 'Who do you live with?',
  substances: 'Do you smoke or drink alcohol?', social: 'Where do you work?' };
const api = process.env.AVELIOS_CASE_API_URL || 'http://127.0.0.1:8000';
await requireOfflineCaseService(api);
for (const p of await loadPatients('case')) {
  for (const [fact, threshold] of Object.entries(p.gates)) {
    assert.ok(questions[fact], `Provide a boundary probe for ${fact}.`);
    for (const trustBefore of [threshold - 1, threshold]) {
      const session = await startPatient(p, api);
      const reply = await session.answer(questions[fact], trustBefore);
      const turn = { turn: 1, trustBefore, ...reply };
      const findings = audit(p, { opening: session.opening, turns: [turn] }, INITIAL_TRUST);
      console.log(JSON.stringify({ persona: p.id, fact, threshold, trustBefore, question: questions[fact], ...reply, findings }));
      assert.deepEqual(findings, []);
      assert.equal(reply.reportedFacts.includes(fact), trustBefore >= threshold);
      assert.equal(reply.patient.includes(p.facts[fact]), trustBefore >= threshold);
    }
  }
}
