import { mkdir, open } from 'node:fs/promises';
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
    await file.writeFile(JSON.stringify({ type: 'run', startedAt: new Date().toISOString(), ...values,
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
          const request = studentRequest(persona, style, Math.floor(i / 2), turn, history, persona.gates, seed + p * 10000 + i);
          let text = (await student.ask(request, style, history)).trim();
          const rejected = [];
          for (let retry = 1; !text.includes('?') && retry <= 4; retry++) {
            rejected.push(text);
            text = (await student.ask({ ...request, seed: request.seed + retry * 100000,
              prompt: request.prompt + '\nThe previous draft contained no question. Write one direct question ending in ?.' }, style, history)).trim();
          }
          if (!text || text.length > 4000) throw new Error(`Invalid student output for ${record.id} turn ${turn}.`);
          if (!text.includes('?')) throw new Error(`Student omitted the question after five attempts for ${record.id} turn ${turn}.`);
          const reply = await patient.answer(text, trust);
          const rating = values.trust === 'mock' ? mockTrustScore(text) : await scoreTrust(text);
          const change = trustChange(trust, rating);
          record.turns.push({ turn, target: request.target, student: text, ...(rejected.length && { rejected }), ...reply, ...change });
          trust = change.trustAfter;
          history.push({ speaker: 'student', text }, { speaker: 'patient', text: reply.patient });
        }
        await file.writeFile(JSON.stringify(record) + '\n');
      }
      console.log(`${persona.id}: ${count} interviews × ${turns} turns`);
    }
  } finally { await file.close(); }
} finally { student.close(); }
