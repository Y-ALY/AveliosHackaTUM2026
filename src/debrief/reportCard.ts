import type { ComparisonRow } from './analyze.js';
import { askHint } from './askHints.js';

/** The comparison is already in the author's expected-topic order. */
export function nextPractice(rows: ComparisonRow[], caseId?: string) {
  const interrupted = rows.filter(row => row.status === 'not-heard' && row.delivery === 'cut_off' && row.notes.length)
    .sort((a, b) => (a.sequence ?? Infinity) - (b.sequence ?? Infinity) || a.topic.localeCompare(b.topic))[0];
  if (interrupted) {
    const topic = interrupted.topic.replaceAll('_', ' ');
    return {
      action: `Ask the patient to repeat the answer about ${topic} before recording it.`,
      evidence: interrupted.question ? 'Audio cut off · Your question' : 'Audio cut off',
      turn: interrupted.sequence, quote: interrupted.question,
      note: interrupted.notes[0],
      reason: 'The reply was cut off, so the detail in your notes still needs confirmation.',
    };
  }
  const expected = rows.filter(row => row.expected);
  for (const row of expected) {
    if (row.status !== 'missed') continue;
    const question = askHint(caseId, row.topic)?.question;
    if (question) return {
      action: `Try asking “${question}”`,
      evidence: `Missed key detail · ${row.topic.replaceAll('_', ' ')}`, turn: null, quote: null,
      reason: `This case has ${expected.length} key history ${expected.length === 1 ? 'topic' : 'topics'}. Your interview left ${row.topic === 'mechanism' ? 'the mechanism of injury' : row.topic.replaceAll('_', ' ')} unconfirmed.`,
    };
  }
  const confirmed = rows.find(row => row.expected && row.status === 'heard' && row.question);
  return confirmed ? {
    action: `In your next interview, cover ${confirmed.topic.replaceAll('_', ' ')} again.`,
    evidence: 'Your question', turn: confirmed.sequence, quote: confirmed.question,
  } : null;
}
