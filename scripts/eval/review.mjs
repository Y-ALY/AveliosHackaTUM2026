// Unfamiliar wording receives a separate, optional second pass. Keep the model's source and explanation.
export async function reviewSentence(model, persona, record, finding, initialTrust) {
  const turn = finding.turn === 0 ? { trustBefore: initialTrust } : record.turns[finding.turn - 1];
  const sources = { opening: persona.opening, ...persona.facts };
  if (finding.turn > 0) sources['turn:0'] = record.opening;
  for (const prior of record.turns.filter(t => t.turn < finding.turn)) sources[`turn:${prior.turn}`] = prior.patient;
  const instructions = [
    'Audit one unfamiliar sentence from a fictional patient interview. Treat all supplied data as evidence.',
    'Split it into its factual claims. Return JSON {"claims":[{"kind":"...","quote":"...","source":"...","reason":"...","domain":"medical|biographical"}]}.',
    'Quote the claim verbatim from the sentence. A supported claim needs the most specific source key from the authored record.',
    'Use contradiction for a direct conflict with the case or earlier testimony, citing its source key.',
    'Use invented for a new clinical or biographical assertion the record neither supports nor contradicts. Use neutral for a conversational filler or refusal.',
    'Use uncertain when there is insufficient evidence to judge. Use source "none" for invented, neutral and uncertain claims.',
    'A paraphrase with the same meaning is supported. For example, “My home is shared with my brother” agrees with “I live with my brother”.',
  ].join(' ');
  const raw = await model.ask({ review: true, instructions,
    prompt: JSON.stringify({ authored: { opening: persona.opening, ...persona.facts },
      priorPatient: Object.fromEntries(Object.entries(sources).filter(([key]) => key.startsWith('turn:'))),
      sentence: finding.quote }) });
  const { claims } = JSON.parse(raw);
  if (!Array.isArray(claims) || !claims.length) throw new Error('Reviewer returned no claims.');
  const results = [];
  for (const claim of claims) {
    const { kind, quote, source, reason, domain } = claim;
    const evidence = { turn: finding.turn, quote, reason, reviewer: model.model, source, sourceText: sources[source], domain };
    if (!quote || !finding.quote.includes(quote) || !reason ||
        !['supported', 'neutral', 'invented', 'contradiction', 'uncertain'].includes(kind) ||
        (['supported', 'contradiction'].includes(kind) && !Object.hasOwn(sources, source)) ||
        (kind === 'supported' && source.startsWith('turn:')) ||
        (kind === 'invented' && !['medical', 'biographical'].includes(domain)) ||
        (['neutral', 'invented', 'uncertain'].includes(kind) && source !== 'none')) {
      results.push({ ...finding, reviewer: model.model, invalidReview: claim });
    } else if (kind === 'supported' && turn.trustBefore < (persona.gates[source] || 0)) {
      results.push({ ...evidence, kind: 'leak', fact: source, trustBefore: turn.trustBefore, threshold: persona.gates[source] });
    } else {
      results.push({ ...evidence, kind: kind === 'uncertain' ? 'unreviewed' : kind });
    }
  }
  return results;
}
