import { readFile } from 'node:fs/promises';
import { personas } from '../../src/personas.ts';
import { factTrustThreshold } from '../../shared/trust.js';
import cards from '../../shared/persona-cards.json' with { type: 'json' };

export async function loadPatients(scope) {
  if (!['all', 'case'].includes(scope)) throw new Error('Choose --personas all or case. All current selections use the case API.');
  const thresholds = JSON.parse(await readFile(new URL('../../shared/fact-trust.json', import.meta.url)));
  const patients = [];
  for (const { id, name, age } of personas) {
    const card = cards[id];
    const clinicalCaseId = card?.clinicalCaseId ?? id;
    const data = JSON.parse(await readFile(new URL(`../../backend/cases/${clinicalCaseId}/v1.json`, import.meta.url)));
    const wording = card?.clinicalCaseId
      ? JSON.parse(await readFile(new URL(`../../backend/patients/${id}.json`, import.meta.url)))
      : {};
    const facts = { ...data.history, ...wording.history };
    const topics = new Set([...Object.keys(facts), ...Object.keys(thresholds[clinicalCaseId] ?? {})]);
    const gates = Object.fromEntries([...topics].map(topic => [topic, factTrustThreshold(id, topic)])
      .filter(([, threshold]) => threshold > 0));
    patients.push({ id, clinicalCaseId, name, age, adapter: 'case-api', version: data.version,
      opening: card?.opening ?? data.opening, facts,
      asides: clinicalCaseId === id ? data.asides ?? {} : {}, restingPain: data.resting_pain, gates });
  }
  for (const persona of patients) {
    for (const key of Object.keys(persona.gates)) {
      if (!Object.hasOwn(persona.facts, key)) throw new Error(`Add authored evidence for ${persona.id}/${key} before evaluating this gate.`);
    }
  }
  return patients;
}

export async function startPatient(persona, api) {
  async function post(path, body) {
    const response = await fetch(new URL(path, api), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Case API ${path} returned HTTP ${response.status}: ${await response.text()}`);
    return response.json();
  }
  const session = await post('/api/v1/sessions', { case_id: persona.id, case_version: persona.version });
  if (session.case.id !== persona.id || session.case.version !== persona.version) throw new Error('Case version mismatch.');
  return {
    opening: session.opening.text, session: session.session_id,
    async answer(student, trustBefore) {
      const start = performance.now();
      const response = await post(`/api/v1/sessions/${session.session_id}/utterances`,
        { text: student, trust_score: trustBefore });
      const latencyMs = Math.round((performance.now() - start) * 1000) / 1000;
      if (!Array.isArray(response.facts_revealed) || typeof response.reply.text !== 'string') {
        throw new Error('Case API must return reply.text and facts_revealed. Restart the current backend.');
      }
      if (response.trust_at_disclosure !== (response.facts_revealed.length ? trustBefore : null)) {
        throw new Error('Case API must confirm the frozen score alongside each disclosed fact list. Restart the current backend.');
      }
      return { patient: response.reply.text, reportedFacts: response.facts_revealed, trustAtDisclosure: response.trust_at_disclosure,
        unconfirmedTopics: response.unconfirmed_topics, interpreter: response.interpreter, latencyMs };
    },
  };
}
