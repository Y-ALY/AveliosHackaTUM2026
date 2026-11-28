import { askHint } from './askHints.js';

const statuses = {
  heard: 'Heard', missed: 'Missed', asked: 'Asked, not confirmed',
  'not-heard': 'Approved, not heard', 'not-asked': 'Not asked',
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
    if (row.discrepancy === 'noted-not-heard') {
      if (unresolved) flag = 'not-said';
      if (row.status === 'not-heard') flag = 'not-confirmed';
    }
    const turn = row.sequence == null ? '' : `Turn ${row.sequence} · `;
    const label = row.topic.replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase());
    const key = row.said ? `${row.sequence ?? ''}|${row.said}` : null;
    const sameAs = key && quoted.has(key) ? quoted.get(key) : null;
    if (key && !sameAs) quoted.set(key, label);
    return {
      topic: row.topic, label, sameAs,
      caseText: row.spec, question: row.question ?? null, said: row.said,
      playback: row.delivery ? turn + deliveries[row.delivery] : null,
      notes: row.notes, flag, status: statuses[row.status],
      suggestion: unresolved ? askHint(caseId, row.topic)?.question ?? null : null,
    };
  });
}
