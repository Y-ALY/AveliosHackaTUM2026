import { mkdir, open, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { INITIAL_TRUST, mockTrustScore, trustChange } from '../../shared/trust.js';
import { scoreTrust } from '../../server/trust/index.js';
import { loadPatients, startPatient } from './patients.mjs';
import { openStudent, studentRequest } from './students.mjs';

const { values } = parseArgs({ options: Object.fromEntries(
  Object.entries({ student: 'openai', trust: 'mock', personas: 'all', interviews: '20', turns: '4',
    seed: '421', out: 'logs/eval/interviews.jsonl', api: process.env.AVELIOS_CASE_API_URL || 'http://127.0.0.1:8000' })
    .map(([key, value]) => [key, { type: 'string', default: value }])) });
const count = Number(values.interviews), turns = Number(values.turns), seed = Number(values.seed);
if (!Number.isSafeInteger(count) || count < 2 || !Number.isSafeInteger(turns) || turns < 2 ||
    !Number.isSafeInteger(seed) || seed < 0) throw new Error('Use at least two interviews and turns, and a nonnegative integer seed.');
if (!['mock', 'model'].includes(values.trust)) throw new Error('Select --trust model or mock.');
if (values.trust === 'model' && !process.env.OPENAI_API_KEY) throw new Error('--trust model requires OPENAI_API_KEY. Use --trust mock offline.');
const patients = await loadPatients(values.personas);
const student = openStudent(values.student);
try {
  await mkdir(dirname(values.out), { recursive: true });
  const file = await open(values.out, 'wx');
  try {
    const trustModule = await readFile(new URL('../../shared/trust.js', import.meta.url));
    await file.writeFile(JSON.stringify({ type: 'run', protocol: 'contextual-text-v1', startedAt: new Date().toISOString(), ...values,
      trustModuleSha256: createHash('sha256').update(trustModule).digest('hex'),
      model: student.model, platform: os.version(), node: process.version, initialTrust: INITIAL_TRUST, patients }) + '\n');
    for (const [p, persona] of patients.entries()) {
      for (let i = 0; i < count; i++) {
        const style = i % 2 ? 'bad' : 'good';
        const patient = await startPatient(persona, values.api);
        const history = [{ speaker: 'patient', text: patient.opening }];
        const record = { type: 'interview', id: `${persona.id}-${i + 1}`, persona: persona.id, session: patient.session,
          style, opening: patient.opening, turns: [] };
        let trust = INITIAL_TRUST;
        for (let turn = 1; turn <= turns; turn++) {
          let request = studentRequest(persona, style, Math.floor(i / 2), turn, history, persona.gates, seed + p * 10000 + i);
          let text;
          const rejected = [];
          for (let retry = 0; retry <= 4; retry++) {
            const draft = await student.ask(request, style, history);
            text = draft?.trim();
            if (text?.includes('?')) break;
            if (draft === null) {
              // Respect a declined topic. The replacement question only offers the patient a pause.
              rejected.push('[model declined the topic]');
              request = { target: 'pause', seed: request.seed + 100000, instructions: 'Ask one brief, neutral English question.',
                prompt: 'Ask the other speaker if they would like a short break before continuing.' };
            } else {
              rejected.push(text || '[empty or undecodable model output]');
              request = { ...request, seed: request.seed + 100000,
                prompt: request.prompt + '\nWrite exactly one short question ending in ?.' };
            }
          }
          if (!text || text.length > 4000) throw new Error(`Invalid student output for ${record.id} turn ${turn}.`);
          if (!text.includes('?')) throw new Error(`Student omitted the question after five attempts for ${record.id} turn ${turn}.`);
          const reply = await patient.answer(text, trust);
          const exchangeId = `${record.id}/${turn}`;
          const input = { exchangeId, text, previousPatientText: history.at(-1).text, patientReply: reply.patient,
            history: record.turns.map(t => ({ exchangeId: t.exchangeId, text: t.student, patientReply: t.patient,
              delta: t.delta, feedbackExchangeId: t.feedbackExchangeId })) };
          const rating = values.trust === 'mock' ? mockTrustScore(input) : await scoreTrust(input);
          if (rating.exchangeId !== exchangeId) throw new Error('Trust scorer must return the ID of the current exchange.');
          const change = trustChange(trust, rating);
          record.turns.push({ turn, exchangeId, target: request.target, student: text, ...(rejected.length && { rejected }),
            ...reply, ...change, delta: rating.delta });
          trust = change.trustAfter;
          history.push({ speaker: 'student', text }, { speaker: 'patient', text: reply.patient });
        }
        await file.writeFile(JSON.stringify(record) + '\n');
      }
      console.log(`${persona.id}: ${count} interviews × ${turns} turns`);
    }
  } finally { await file.close(); }
} finally { student.close(); }
