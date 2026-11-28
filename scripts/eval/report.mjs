import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { audit, contextualSummary, realVoiceLatency, summarize } from './metrics.mjs';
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
const contextual = run.protocol === 'contextual-text-v1';
const summarizeRun = contextual ? contextualSummary : summarize;
if (run.type !== 'run' || !patients.size || run.initialTrust !== 50 ||
    interviews.length !== patients.size * Number(run.interviews) ||
    new Set(interviews.map(i => i.id)).size !== interviews.length) throw new Error('Incomplete or duplicate evaluation records.');
if (contextual && (interviews.some(r => !r.session) || new Set(interviews.map(r => r.session)).size !== interviews.length)) {
  throw new Error('Contextual eval requires an independent case API session for each interview.');
}
for (const record of interviews) {
  const p = patients.get(record.persona);
  if (!p || record.turns.length !== Number(run.turns)) throw new Error(`Incomplete interview ${record.id}`);
  let previous = run.initialTrust;
  for (const [index, turn] of record.turns.entries()) {
    if (turn.turn !== index + 1 || turn.trustBefore !== previous || !Number.isInteger(turn.trustAfter) ||
        turn.trustAfter < 0 || turn.trustAfter > 100) throw new Error(`Invalid trust snapshot ${record.id}, turn ${turn.turn}`);
    if (contextual && (turn.exchangeId !== `${record.id}/${turn.turn}` || !Number.isInteger(turn.delta) ||
        turn.trustAfter !== Math.max(0, Math.min(100, previous + turn.delta)) ||
        turn.trustAtDisclosure !== (turn.reportedFacts.length ? turn.trustBefore : null) ||
        !Number.isFinite(turn.latencyMs) || turn.latencyMs < 0)) throw new Error(`Invalid scored exchange ${record.id}/${turn.turn}`);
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
    byPersonaAndStyle[`${p.id}/${style}`] = summarizeRun(rows);
  }
}
const examples = {};
if (contextual) {
  for (const interview of interviews) {
    const caseSpec = patients.get(interview.persona);
    const previous = new Map();
    for (const turn of interview.turns) {
      const quote = { exchangeId: turn.exchangeId, trustBefore: turn.trustBefore, student: turn.student, patient: turn.patient };
      if (!examples.belowThresholdRefusal && turn.trustBefore < turn.targetThreshold &&
          turn.patient.includes("I'd rather leave that for later.")) {
        examples.belowThresholdRefusal = { ...quote, target: turn.target, minimum: turn.targetThreshold };
      }
      for (const id of turn.reportedFacts) {
        const authored = caseSpec.facts[id];
        if (!authored || !turn.patient.includes(authored)) continue;
        if (!examples.groundedMedicalDetail && ['location', 'timing', 'rest', 'medications'].includes(id)) {
          examples.groundedMedicalDetail = { ...quote, fact: id, authored };
        }
        if (!examples.repeatedAnswer && previous.has(id)) {
          examples.repeatedAnswer = { fact: id, authored, first: previous.get(id), later: quote };
        }
        previous.set(id, quote);
      }
    }
  }
}
const overall = summarizeRun(interviews);
if (voiceExports.length) {
  const sessions = await Promise.all(voiceExports.map(async file => JSON.parse(await readFile(file, 'utf8'))));
  overall.realVoiceTurnLatency = realVoiceLatency(sessions);
}
console.log(JSON.stringify({ student: run.student, model: run.model, trust: run.trust, initialTrust: run.initialTrust,
  overall,
  ...(contextual && { byAssignedStyle: Object.fromEntries([['caring', 'good'], ['blunt', 'bad']].map(
    ([name, value]) => [name, summarizeRun(interviews.filter(i => i.style === value))])), examples }), byPersonaAndStyle,
  evidence: interviews.filter(r => r.findings.length).map(r => ({ id: r.id, findings: contextual
    ? r.findings.map(f => ({ ...f, student: r.turns[f.turn - 1]?.student, patient: f.turn ? r.turns[f.turn - 1].patient : r.opening }))
    : r.findings })) }, null, 2));
