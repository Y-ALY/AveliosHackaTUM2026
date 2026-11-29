import { askHint } from './askHints.js';

const statuses = {
  heard: 'Heard', missed: 'Missed', asked: 'Asked, not confirmed',
  'not-heard': 'Approved, not heard', 'not-asked': 'Not asked', unassessed: 'Unassessed',
};
const deliveries = {
  played: 'Audio played', text: 'Shown as text', cut_off: 'Audio cut off', unconfirmed: 'Audio unconfirmed',
};

export function factRows(rows, caseId) {
  // One patient reply often confirms several topics: quote it once, then point back to the first row.
  const quoted = new Map();
  return rows.map(row => {
    const unresolved = ['missed', 'asked', 'not-asked'].includes(row.status);
    let flag = null;
    if (row.status !== 'unassessed' && row.discrepancy === 'noted-not-heard') {
      // "Not said" needs complete evidence: either nothing was asked, or the reply's words were delivered.
      const delivered = row.delivery === 'played' || row.delivery === 'text';
      const complete = row.status === 'missed' || row.status === 'not-asked' || (row.status === 'asked' && delivered);
      flag = complete ? 'not-said' : 'not-confirmed';
    }
    const turn = row.sequence == null ? '' : `Turn ${row.sequence} · `;
    const label = row.topic.replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase());
    // Merge only replies known to come from the same exchange; identical words from unknown turns stay separate.
    const exchange = row.exchangeId ?? (row.sequence == null ? null : `turn-${row.sequence}`);
    const key = row.said && exchange ? `${exchange}|${row.said}` : null;
    const sameAs = key && quoted.has(key) ? quoted.get(key) : null;
    if (key && !sameAs) quoted.set(key, label);
    return {
      topic: row.topic, label, sameAs,
      caseText: row.spec, question: row.question ?? null, said: row.speakerName ? row.speakerName + ': ' + row.said : row.said,
      playback: row.delivery ? turn + deliveries[row.delivery] : null,
      notes: row.notes, flag, status: statuses[row.status],
      suggestion: unresolved ? askHint(caseId, row.topic)?.question ?? null : null,
    };
  });
}
