import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { mockTrustScore, trustChange } from '../../shared/trust.js';

// Feedback wording may evolve. A changed numerical score invalidates replay of the recorded disclosure path.
const summary = [];
for (const path of process.argv.slice(2)) {
  const bytes = await readFile(path);
  const [header, ...sessions] = (path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString().trim().split('\n').map(JSON.parse);
  assert.equal(header.protocol, 'contextual-text-v1');
  assert.equal(header.trust, 'mock');
  assert.equal(sessions.length, header.patients.length * Number(header.interviews));
  let turns = 0;
  const changedFeedback = [];
  for (const session of sessions) {
    let previousPatientText = session.opening;
    let score = header.initialTrust;
    const history = [];
    for (const t of session.turns) {
      assert.equal(score, t.trustBefore, t.exchangeId);
      const input = { exchangeId: t.exchangeId, text: t.student, previousPatientText, patientReply: t.patient, history };
      const rating = mockTrustScore(input);
      score = trustChange(score, rating).trustAfter;
      assert.equal(rating.delta, t.delta, t.exchangeId);
      assert.equal(score, t.trustAfter, t.exchangeId);
      if (t.trustReason !== rating.reason || t.feedbackFlag !== rating.feedbackFlag || t.feedbackExchangeId !== rating.feedbackExchangeId) {
        changedFeedback.push({ exchangeId: t.exchangeId, student: t.student, previousPatientText,
          recorded: { flag: t.feedbackFlag, reason: t.trustReason }, current: { flag: rating.feedbackFlag, reason: rating.reason } });
      }
      previousPatientText = t.patient;
      history.push({ exchangeId: t.exchangeId, text: t.student, patientReply: t.patient, delta: rating.delta, feedbackExchangeId: rating.feedbackExchangeId });
      turns++;
    }
  }
  summary.push({ seed: header.seed, recordedRubric: header.trustModuleSha256, sessions: sessions.length, matchingScoreChanges: turns, changedFeedback });
}
assert.ok(summary.length, 'Supply one or more contextual traces.');
const rubric = await readFile(new URL('../../shared/trust.js', import.meta.url));
console.log(JSON.stringify({ currentRubric: createHash('sha256').update(rubric).digest('hex'), traces: summary }, null, 2));
