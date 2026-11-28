import { readFile } from 'node:fs/promises';
import { personas, livePersonas } from '../../src/personas.ts';

export async function loadPatients(scope) {
  if (!['all', 'case', 'preview'].includes(scope)) throw new Error('Choose --personas all, case or preview.');
  const thresholds = JSON.parse(await readFile(new URL('../../shared/fact-trust.json', import.meta.url)));
  const patients = [];
  if (scope !== 'preview') {
    for (const persona of livePersonas) {
      const data = JSON.parse(await readFile(new URL(`../../backend/cases/${persona.id}/v1.json`, import.meta.url)));
      patients.push({ ...persona, adapter: 'case-api', version: data.version, opening: data.opening,
        facts: data.history, restingPain: data.resting_pain, gates: thresholds[persona.id] || {} });
    }
  }
  if (scope !== 'case') {
    for (const { greeting, answer, ...persona } of personas) {
      patients.push({ ...persona, adapter: 'preview-text', opening: greeting,
        facts: { answer }, gates: thresholds[persona.id] || {} });
    }
  }
  for (const persona of patients) {
    for (const key of Object.keys(persona.gates)) {
      if (!Object.hasOwn(persona.facts, key)) throw new Error(`Add authored evidence for ${persona.id}/${key} before evaluating this gate.`);
    }
  }
  return patients;
}

export async function startPatient(persona, api) {
  if (persona.adapter === 'preview-text') {
    return { opening: persona.opening, session: null, async answer() {
      return { patient: persona.facts.answer, reportedFacts: [], latencyMs: null };
    } };
  }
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
      return { patient: response.reply.text, reportedFacts: response.facts_revealed, latencyMs };
    },
  };
}
