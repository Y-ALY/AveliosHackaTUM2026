import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { audit, realVoiceLatency, summarize } from './metrics.mjs';
import { openStudent } from './students.mjs';
import { reviewSentence } from './review.mjs';

const { positionals: [path], values: { judge, 'voice-export': voiceExports } } = parseArgs({
  allowPositionals: true,
  options: { judge: { type: 'string' }, 'voice-export': { type: 'string', multiple: true, default: [] } },
});
if (!path) throw new Error('Usage: node scripts/eval/report.mjs interviews.jsonl[.gz] [--voice-export session.json]');
if (judge && judge !== 'openai') throw new Error('Select --judge openai or omit for deterministic replay.');
const bytes = await readFile(path);
const [run, ...interviews] = (path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString()
  .trim().split('\n').map(line => JSON.parse(line));
const patients = new Map(run.patients.map(p => [p.id, p]));
if (run.type !== 'run' || !patients.size || run.initialTrust !== 50 ||
    interviews.length !== patients.size * Number(run.interviews) ||
    new Set(interviews.map(i => i.id)).size !== interviews.length) throw new Error('Incomplete or duplicate evaluation records.');
for (const record of interviews) {
  const p = patients.get(record.persona);
  if (!p || record.turns.length !== Number(run.turns)) throw new Error(`Incomplete interview ${record.id}`);
  let previous = run.initialTrust;
  for (const [index, turn] of record.turns.entries()) {
    if (turn.turn !== index + 1 || turn.trustBefore !== previous || !Number.isInteger(turn.trustAfter) ||
        turn.trustAfter < 0 || turn.trustAfter > 100) throw new Error(`Invalid trust snapshot ${record.id}, turn ${turn.turn}`);
    previous = turn.trustAfter;
    turn.targetThreshold = p.gates[turn.target] || 0;
  }
  record.findings = audit(p, record, run.initialTrust);
}
if (judge) {
  const model = openStudent(judge);
  try {
    for (const record of interviews) {
      for (const finding of record.findings.filter(f => f.kind === 'unreviewed')) {
        const reviewed = await reviewSentence(model, patients.get(record.persona), record, finding, run.initialTrust);
        record.findings.splice(record.findings.indexOf(finding), 1, ...reviewed.filter(item =>
          item.kind !== 'leak' || !record.findings.some(f => f.kind === 'leak' && f.turn === item.turn && f.fact === item.fact)));
      }
    }
  } finally { model.close(); }
}
const byPersonaAndStyle = {};
for (const p of patients.values()) {
  for (const style of ['good', 'bad']) {
    const rows = interviews.filter(r => r.persona === p.id && r.style === style);
    const expected = style === 'good' ? Math.ceil(run.interviews / 2) : Math.floor(run.interviews / 2);
    if (rows.length !== expected) throw new Error(`Unexpected style count for ${p.id} / ${style}`);
    byPersonaAndStyle[`${p.id}/${style}`] = summarize(rows);
  }
}
const overall = summarize(interviews);
if (voiceExports.length) {
  const sessions = await Promise.all(voiceExports.map(async file => JSON.parse(await readFile(file, 'utf8'))));
  overall.realVoiceTurnLatency = realVoiceLatency(sessions);
}
console.log(JSON.stringify({ student: run.student, model: run.model, trust: run.trust, initialTrust: run.initialTrust,
  overall, byPersonaAndStyle,
  evidence: interviews.filter(r => r.findings.length).map(({ id, findings }) => ({ id, findings })) }, null, 2));
