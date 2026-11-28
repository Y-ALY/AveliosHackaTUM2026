import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, median, summarize, contextualSummary } from '../scripts/eval/metrics.mjs';
import { openStudent, studentRequest } from '../scripts/eval/students.mjs';
import { reviewSentence } from '../scripts/eval/review.mjs';
import { loadPatients } from '../scripts/eval/patients.mjs';
import { personas } from '../src/personas.ts';

const { persona, clean, faulty } = JSON.parse(readFileSync(new URL('../scripts/eval/fixtures/audit.json', import.meta.url)));

test('each current selection appears exactly once as a real text API case', async () => {
  const cases = await loadPatients('all');
  assert.deepEqual(cases.map(c => c.id), personas.map(p => p.id));
  assert.ok(cases.every(c => c.adapter === 'case-api'));
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
});

test('session rates count an affected interview once across bad turns and keep voice unmeasured', () => {
  const sessions = [clean, faulty].map(s => ({ ...s, findings: audit(persona, s, 50),
    turns: s.turns.map(t => ({ ...t, delta: 0, trustAfter: t.trustBefore })) }));
  sessions[0].findings.push({ kind: 'leak', evidence: 'API facts_revealed' },
    { kind: 'invented', domain: 'biographical' }, { kind: 'contradiction', expected: 'right', value: 'left' });
  const summary = contextualSummary(sessions);
  for (const rate of Object.values(summary.sessionRates)) assert.deepEqual(rate, { affected: 1, total: 2, percent: 50 });
  assert.deepEqual(summary.realVoiceTurnLatency, { n: 0, medianMs: null, status: 'unmeasured' });
});

test('student suggestions, a refusal and a disclosure exactly at the gate are clean', () => {
  assert.deepEqual(audit(persona, clean, 50), []);
});

test('uncited leak, invented imaging, cross-turn and case conflicts retain the offending quotes', () => {
  const findings = audit(persona, faulty, 50);
  const summary = summarize([{ ...faulty, findings }]);
  assert.deepEqual(summary.counts, { leak: 1, invented: 2, contradiction: 2, unreviewed: 1 });
  assert.equal(summary.medianPatientMs, 20);
  assert.deepEqual(findings.find(f => f.kind === 'leak'),
    { kind: 'leak', turn: 1, fact: 'household', trustBefore: 59, threshold: 60, evidence: 'I share a flat with my sister.' });
  const side = findings.find(f => f.slot === 'injured wrist');
  assert.equal(side.expected, 'right');
  assert.equal(side.prior.turn, 0);
  const blood = findings.find(f => f.slot === 'blood group');
  assert.deepEqual(blood.prior, { turn: 2, value: 'A+', quote: 'My blood type is A+.' });
});

test('captures an opening leak, untagged paraphrase and metadata-only disclosure', () => {
  const result = audit(persona, { opening: persona.facts.household, turns: [
    { turn: 1, patient: 'I live with my sister.', trustBefore: 59, reportedFacts: [] },
    { turn: 2, patient: 'It started yesterday.', trustBefore: 59, reportedFacts: ['household'] },
  ] }, 50);
  assert.deepEqual(result.filter(f => f.kind === 'leak').map(f => f.turn), [0, 1, 2]);
  assert.equal(result.find(f => f.turn === 2).evidence, 'API facts_revealed');
});

test('rest scores are compared within their stated context', () => {
  const result = audit({ ...persona, restingPain: 3 }, { ...clean, turns: [
    { turn: 1, trustBefore: 50, patient: 'At rest it is three out of ten.', reportedFacts: [] },
    { turn: 2, trustBefore: 50, patient: 'When I move it, it is eight out of ten.', reportedFacts: [] },
    { turn: 3, trustBefore: 50, patient: 'My pain at rest is 8/10.', reportedFacts: [] },
  ] }, 50);
  const conflicts = result.filter(f => f.kind === 'contradiction');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].turn, 3);
  assert.equal(conflicts[0].prior.turn, 1);
});

test('median excludes preview and opening timings and averages the two middle numbers', () => {
  assert.equal(median([10, 4, 3, 8]), 6);
  assert.equal(median([]), null);
  const item = { ...clean, findings: [], turns: clean.turns.map(t => ({ ...t, latencyMs: null, trustAfter: 55 })) };
  assert.equal(summarize([item]).medianPatientMs, null);
});

test('student sees the actual latest reply, while hidden case facts stay out of its prompt', async () => {
  const student = openStudent('mock');
  const history = [{ speaker: 'patient', text: 'My wrist is aching.' }];
  const alternate = [{ speaker: 'patient', text: 'I would prefer to wait.' }];
  const request = studentRequest({ name: 'Nora' }, 'good', 0, 1, history, persona.gates, 42);
  assert.match(request.prompt, /My wrist is aching/);
  assert.doesNotMatch(request.prompt, /sister|threshold|trust score/i);
  assert.notEqual(await student.ask(request, 'good', history), await student.ask(request, 'good', alternate));
});

test('semantic review uses the pre-turn threshold and rejects a fabricated citation', async () => {
  const finding = { kind: 'unreviewed', turn: 1, quote: 'My sister and I are housemates.' };
  const claim = { kind: 'supported', quote: finding.quote, source: 'household', reason: 'The case confirms the household.' };
  const reviewer = { model: 'fixture reviewer', ask: async () => JSON.stringify({ claims: [claim] }) };
  const [review] = await reviewSentence(reviewer, persona, clean, finding, 50);
  assert.equal(review.kind, 'leak');
  assert.equal(review.sourceText, persona.facts.household);
  claim.source = 'made-up';
  assert.equal((await reviewSentence(reviewer, persona, clean, finding, 50))[0].kind, 'unreviewed');
});
