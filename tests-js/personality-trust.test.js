import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TrustSession, applyPersonalityEvent, penalizeRoughExam } from '../shared/trust.js';
import { createTurnState, enqueueTurn } from '../server/patient/live.js';
import matrix from '../shared/personality-trust.json' with { type: 'json' };
import presets from '../shared/personality-presets.json' with { type: 'json' };

const penalty = { trigger_id: 'rambling_or_repetition', kind: 'penalty', trust_delta: -4,
  patient_reaction_cue: 'Sigh and glance at the clock.', reason: 'Rambled for 72 words.' };

test('a personality event moves trust once per turn and is logged as a personality change', () => {
  const log = [];
  const ledger = new TrustSession(() => ({}), event => log.push(event), 50);
  const event = applyPersonalityEvent(ledger, { sequence: 3, personality_event: penalty });
  assert.equal(ledger.score, 46);
  assert.equal(event.trustSource, 'personality');
  assert.equal(event.feedbackFlag, 'personality_rambling_or_repetition');
  assert.match(event.trustReason, /Rambled for 72 words\. Sigh/);
  assert.equal(applyPersonalityEvent(ledger, { sequence: 3, personality_event: penalty }), null);
  applyPersonalityEvent(ledger, { sequence: 4, personality_event: { ...penalty, kind: 'recovery', trust_delta: 4, reason: 'Summarized.' } });
  assert.equal(ledger.score, 50);
  assert.equal(applyPersonalityEvent(ledger, { sequence: 5 }), null);
  assert.equal(log.length, 2);
});

test('rough exams still cost the same through the shared adjustment', () => {
  const ledger = new TrustSession(() => ({}), () => {}, 40);
  penalizeRoughExam(ledger, { rough: true, event_id: 'e1', sequence: 2, side: 'right', region: 'wrist', reply: { text: 'Ow!' } });
  assert.equal(ledger.score, 35);
});

test('live voice starts at the personality starting trust and applies the event before scoring the exchange', async () => {
  const seen = [];
  const session = createTurnState(input => ({ exchangeId: input.exchangeId, delta: 0, reason: 'none', feedbackFlag: null,
    feedbackExchangeId: null, source: 'mock' }), 40);
  assert.equal(session.ledger.score, 40);
  const turn = await enqueueTurn(session, { request_id: 'a', text: 'Do you drink alcohol?', interrupted: false }, trust => {
    seen.push(trust);
    return { result: { sequence: 1, reply: { text: 'No.' }, personality_event: { ...penalty, trigger_id: 'rushed_sensitive_topic', trust_delta: -5 } },
      previousPatientText: '' };
  });
  assert.deepEqual(seen, [40]);
  assert.equal(turn.personality_trust.trustAfter, 35);
  assert.equal(session.ledger.score, 35);
});

test('every personality preset maps to an archetype, and only trust appears in the matrix', () => {
  for (const preset of presets.personalities) assert.ok(matrix.archetypes[matrix.presets[preset.id]], preset.id);
  for (const archetype of Object.values(matrix.archetypes)) {
    assert.ok(archetype.starting_trust >= 0 && archetype.starting_trust <= 100);
    for (const item of archetype.sensitivities) {
      assert.ok(item.trust_delta < 0 && item.recovery_delta > 0);
      assert.deepEqual(Object.keys(item).sort(), ['patient_reaction_cue', 'recovery_action', 'recovery_delta', 'trigger_id', 'trigger_label', 'trust_delta']);
    }
  }
});
