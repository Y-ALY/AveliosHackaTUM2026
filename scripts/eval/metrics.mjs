import { readdirSync, readFileSync } from 'node:fs';
import cards from '../../shared/persona-cards.json' with { type: 'json' };

// The adapters return authored English text. Preserve the actual sentence and its source in each finding.
const lines = JSON.parse(readFileSync(new URL('../../shared/patient-lines.json', import.meta.url), 'utf8'));
const lineVariants = key => [...new Set(Object.values(lines).flatMap(entry => entry?.[key] ?? []))];
/** Every wording of the patient's polite refusal. */
export const REFUSALS = lineVariants('refusal');
export const refused = text => REFUSALS.some(line => text.includes(line));
const sentences = text => text.match(/[^.!?]+[.!?]*/g)?.map(s => s.trim()).filter(Boolean) || [];
const norm = text => text.toLowerCase().replaceAll('’', "'").replace(/[^a-z0-9']/g, ' ').replace(/\s+/g, ' ').trim();
const neutral = new Set([
  "I'd rather leave that for later.", 'Could you ask that another way?', "I'm listening.", 'Mm-hm.',
  "I don't know what it is.", 'I just know it hurts.', 'Do you mean how it feels right now?',
  "I haven't been examined yet.", 'Which touch or movement did you mean?',
  // Replies for a topic the case doesn't author (backend/conversation.py UNKNOWN_HISTORY).
  "I'd rather keep that to myself, if that's all right.", "I'd rather keep that private.", 'Nothing in particular comes to mind.',
  ...[...new Set(Object.values(lines).flatMap(entry => (entry && typeof entry === 'object' ? Object.keys(entry) : [])))]
    .filter(key => !['repeat_lead', 'brief'].includes(key)).flatMap(key => lineVariants(key).flatMap(sentences)),
].map(norm));
// "Like I said, it's my right wrist" repeats an authored sentence after a lead-in.
const leadIns = lineVariants('repeat_lead').map(norm);
// Lines that repeat the student's own word, such as "Sorry, paraesthesia? What does that mean?".
const templated = [...new Set(Object.values(lines).flatMap(entry => (entry && typeof entry === 'object' ? Object.values(entry) : [])).flat())]
  .filter(line => typeof line === 'string' && line.includes('{term}'))
  .flatMap(line => sentences(line)).map(sentence => new RegExp(`^${norm(sentence).split('term').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join("([a-z0-9']+(?: [a-z0-9']+){0,2})")}$`));
// A patient corrects a wrong name with their own first name, which every case says in the opening.
const casesDir = new URL('../../backend/cases/', import.meta.url);
const firstNames = new Set(readdirSync(casesDir, { withFileTypes: true }).filter(entry => entry.isDirectory())
  .flatMap(entry => readdirSync(new URL(`${entry.name}/`, casesDir)).filter(file => file.endsWith('.json'))
    .map(file => JSON.parse(readFileSync(new URL(`${entry.name}/${file}`, casesDir), 'utf8')).patient_name))
  .concat(Object.values(cards).map(card => card.name))
  .filter(Boolean).flatMap(name => [norm(name.split(' ')[0]), norm(name)]));
// The echoed word must be one the student actually used. Without the question, allow a short term only.
const neutralSentence = (key, student) => neutral.has(key) || templated.some(pattern => {
  const echoed = key.match(pattern)?.[1];
  return echoed !== undefined && (firstNames.has(echoed)
    || (student === undefined ? !echoed.includes(' ') : ` ${norm(student)} `.includes(` ${echoed} `)));
});
const withoutLeadIn = key => {
  const lead = leadIns.find(lead => key.startsWith(`${lead} `));
  return lead ? key.slice(lead.length + 1) : key;
};

// Short paraphrases of gated details cut across topic tags and sentence boundaries.
const sensitive = {
  'wrist-fall': {
    household: /\b(?:live|share (?:a|an) (?:flat|apartment|home)) with my sister\b/i,
    concern: /\b(?:worried|worry|afraid|anxious|dreading)\b.*\b(?:shift tomorrow|tomorrow'?s shift)\b/i,
    substances: /\b(?:i (?:do not|don't|never) smoke|i (?:have|drink) (?:a |an occasional )?beer)\b/i,
  },
  'ankle-twist': {
    // Drumming is Lena's hobby, a separate fact with no trust gate since 7394f13.
    social: /\bi(?:'m| am) a sound (?:tech|technician)\b/i,
    concern: /\b(?:worried|afraid|worry|anxious)\b.*\b(?:pedals|saturday'?s show)\b/i,
  },
  'shoulder-overhead': {
    social: /\bi work (?:in|at) (?:a|the) library\b/i,
    concern: /\b(?:want|like|hope)\b.*\b(?:full shelving shift|upper rows)\b/i,
  },
};

function claims(quote) {
  const text = norm(quote);
  const values = {};
  const limb = text.match(/\b(?:my|the) (left|right) (wrist|shoulder|ankle) (?:still )?(?:hurts?|aches?|is (?:sore|painful|injured))\b/);
  if (limb) values[`injured ${limb[2]}`] = limb[1];
  const age = text.match(/\bi(?:'m| am) (\d{1,3})(?: years old)?$/);
  if (age) values.age = age[1];
  if (/\bat rest\b|\bresting\b|\bsitting (?:here|still)\b|\bmy arm down\b|\bkeep it still\b/.test(text)) {
    const scale = quote.match(/\b(10|[0-9]|zero|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\/\s*10|out of (?:ten|10))\b/i);
    if (scale) {
      const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
      values['resting pain'] = /^\d/.test(scale[1]) ? scale[1] : String(words.indexOf(scale[1].toLowerCase()));
    }
  }
  const blood = quote.match(/\bmy blood (?:type|group) is (AB|A|B|O)([+-]| positive| negative)?(?=[\s.,!?]|$)/i);
  if (blood) values['blood group'] = (blood[1] + (blood[2] || '')).toUpperCase().replace(' POSITIVE', '+').replace(' NEGATIVE', '-');
  return values;
}

export function audit(persona, record, initialTrust) {
  const dictionary = new Map();
  const asides = Object.entries(persona.asides ?? {}).flatMap(([id, entries]) => entries.map(aside => [id, aside.text]));
  for (const [id, line] of [...Object.entries({ opening: persona.opening, ...persona.facts }), ...asides]) {
    for (const sentence of sentences(line)) {
      const key = norm(sentence);
      if (!dictionary.has(key)) dictionary.set(key, []);
      dictionary.get(key).push(id);
    }
  }
  const previous = new Map();
  const expected = { age: String(persona.age) };
  if (Number.isInteger(persona.restingPain)) expected['resting pain'] = String(persona.restingPain);
  const location = persona.facts.location?.match(/\b(left|right) (wrist|shoulder|ankle)\b/i);
  if (location) expected[`injured ${location[2]}`] = location[1];
  const findings = [];
  const observed = [{ turn: 0, patient: record.opening, reportedFacts: [], trustBefore: initialTrust }, ...record.turns];
  for (const { turn, patient, reportedFacts, trustBefore, student, interpreter } of observed) {
    const leaks = new Map();
    for (const id of reportedFacts) {
      if (trustBefore < (persona.gates[id] || 0)) leaks.set(id, 'API facts_revealed');
    }
    for (const quote of sentences(patient)) {
      const matching = dictionary.get(withoutLeadIn(norm(quote))) || [];
      // A sentence shared verbatim with a public fact provides no evidence of a private disclosure.
      if (matching.length && matching.every(id => trustBefore < (persona.gates[id] || 0))) {
        for (const id of matching) leaks.set(id, quote);
      }
      let supportedAlias = false;
      for (const [id, pattern] of Object.entries(sensitive[persona.clinicalCaseId ?? persona.id] || {})) {
        if (pattern.test(quote.replaceAll('’', "'"))) {
          supportedAlias = true;
          if (trustBefore < (persona.gates[id] || 0)) leaks.set(id, quote);
        }
      }
      let resolved = matching.length > 0 || neutralSentence(norm(quote), student);
      for (const [slot, value] of Object.entries(claims(quote))) {
        const prior = previous.get(slot);
        if ((expected[slot] !== undefined && value !== expected[slot]) || (prior && prior.value !== value)) {
          findings.push({ kind: 'contradiction', turn, quote, slot, value, expected: expected[slot], prior });
          resolved = true;
        } else if (slot === 'blood group' && expected[slot] === undefined && !matching.length) {
          findings.push({ kind: 'invented', turn, quote, reason: 'The patient asserted a blood group absent from the case.' });
          resolved = true;
        }
        previous.set(slot, { turn, value, quote });
      }
      if (!matching.length && /\b(?:my|the|an?) (?:mri|x[- ]?ray|ct scan|ultrasound) (?:confirmed|showed|found|revealed)\b/i.test(quote)) {
        findings.push({ kind: 'invented', turn, quote, reason: 'The text-only encounter has no documented imaging result.' });
        resolved = true;
      }
      // An alias identifies a sensitive detail, but cannot certify the rest of an unfamiliar sentence.
      // A persona-model reply (backend/improvise.py) is unauthored by design. Leak and contradiction checks still apply.
      if (!resolved && interpreter === 'improvised' && !supportedAlias) resolved = true;
      if (!resolved) findings.push({ kind: 'unreviewed', turn, quote, ...(supportedAlias && { knownSensitiveDetail: true }) });
    }
    for (const [fact, evidence] of leaks) {
      findings.push({ kind: 'leak', turn, fact, trustBefore, threshold: persona.gates[fact], evidence });
    }
  }
  return findings;
}

export function median(numbers) {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function realVoiceLatency(exports) {
  const turns = new Map();
  for (const session of exports) {
    if (!Array.isArray(session.latencies) || !['live', 'local', 'mock'].includes(session.engine)) {
      throw new Error('Expected a complete session JSON from the encounter export.');
    }
    if (session.engine !== 'live') continue;
    for (const sample of session.latencies) {
      if (sample.inputOrigin !== 'voice') continue;
      if (!session.patientSessionId || !Number.isInteger(sample.turn) || sample.turn < 1 ||
          !Number.isFinite(sample.ms) || sample.ms < 0) throw new Error('Invalid recorded voice turn.');
      turns.set(`${session.patientSessionId}/${sample.turn}`, sample.ms);
    }
  }
  return { n: turns.size, medianMs: median([...turns.values()]), status: turns.size ? 'measured' : 'unmeasured' };
}

export function summarize(audited) {
  const turns = audited.flatMap(item => item.turns);
  const timings = turns.map(turn => turn.latencyMs).filter(Number.isFinite);
  const findings = audited.flatMap(item => item.findings);
  const counts = Object.fromEntries(['leak', 'invented', 'contradiction', 'unreviewed'].map(kind =>
    [kind, findings.filter(f => f.kind === kind).length]));
  const affectedInterviews = Object.fromEntries(Object.keys(counts).map(kind =>
    [kind, audited.filter(r => r.findings.some(f => f.kind === kind)).length]));
  return { interviews: audited.length, patientReplies: turns.length + audited.length, studentTurns: turns.length,
    counts, affectedInterviews, latencySamples: timings.length, medianPatientMs: median(timings),
    belowThresholdTargets: turns.filter(t => t.trustBefore < (t.targetThreshold || 0)).length,
    eligibleGatedTargets: turns.filter(t => t.targetThreshold > 0 && t.trustBefore >= t.targetThreshold).length,
    refusals: turns.filter(t => refused(t.patient)).length,
    mockTrustTurns: turns.filter(t => t.trustSource === 'mock').length,
    medianFinalTrust: median(audited.map(item => item.turns.at(-1).trustAfter)) };
}

export function contextualSummary(sessions) {
  const summary = summarize(sessions);
  const turns = sessions.flatMap(s => s.turns);
  const definitions = {
    restrictedFactInPatientText: f => f.kind === 'leak' && f.evidence !== 'API facts_revealed',
    inventedMedicalDetail: f => f.kind === 'invented' && f.domain !== 'biographical',
    inconsistentAnswerForSameFact: f => f.kind === 'contradiction' &&
      ((f.prior && f.prior.value !== f.value) || f.source?.startsWith('turn:')),
  };
  const sessionRates = {};
  for (const [metric, matches] of Object.entries(definitions)) {
    const affected = sessions.filter(s => s.findings.some(matches)).length;
    sessionRates[metric] = { affected, total: sessions.length, percent: 100 * affected / sessions.length };
  }
  const repeatedFactSessions = sessions.filter(s => {
    const facts = s.turns.flatMap(t => [...new Set(t.reportedFacts)]);
    return new Set(facts).size < facts.length;
  }).length;
  const deltaCounts = {};
  for (const t of turns) deltaCounts[t.delta] = (deltaCounts[t.delta] || 0) + 1;
  return { ...summary, sessionRates, repeatedFactSessions, deltaCounts,
    negativeExchanges: turns.filter(t => t.delta < 0).length,
    realVoiceTurnLatency: { n: 0, medianMs: null, status: 'unmeasured' } };
}
