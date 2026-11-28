import type { FactRowView } from './factRows.js';
import { Empty, Tag } from './DebriefSections';

const tones = {
  Heard: 'good', Missed: 'bad', 'Asked, not confirmed': 'warn', 'Approved, not heard': 'warn', 'Not asked': 'neutral', Unassessed: 'neutral',
} as const;

export default function FactTable({ rows, hasFacts, notesEmpty }: { rows: FactRowView[]; hasFacts: boolean; notesEmpty: boolean }) {
  return <section id="debrief-compare" aria-label="Case, responses and notes">
    {!hasFacts ? <Empty title="Nothing to compare yet">No fact list is available for this session.</Empty>
      : !rows.length ? <Empty title="No facts to compare." />
      : <div className="debrief-table-wrap"><table className="debrief-table" aria-label="Case, responses and notes">
        <caption className="debrief-meta">
          {notesEmpty && 'No notes were taken. '}Notes are matched by keywords and do not affect your score.
        </caption>
        <thead><tr>{['History topic', 'Your question', "Patient's words", 'Your note · not scored', 'Status'].map(header =>
          <th scope="col" key={header}>{header}</th>)}</tr></thead>
        {rows.map(row => <tbody key={row.topic}>
          <tr>
            <th scope="row">{row.label}{row.caseText && <span className="debrief-meta">Case: {row.caseText}</span>}</th>
            <td>{row.question ? `“${row.question}”` : '—'}</td>
            <td>{row.sameAs ? <span className="debrief-meta">Same answer as {row.sameAs}</span> : row.said ? `“${row.said}”` : '—'}{row.playback && <span className="debrief-meta">{row.playback}</span>}</td>
            <td>{row.notes.length ? row.notes.map((line, i) => <div key={i}>{line}</div>) : '—'}
              {!notesEmpty && row.status === 'Heard' && !row.notes.length && <span className="debrief-meta">Heard but not in notes</span>}
              {row.flag && <Tag tone="warn">{row.flag === 'not-said' ? 'Not said by the patient' : 'Not confirmed in the recorded exchange'}</Tag>}
            </td>
            <td><Tag tone={tones[row.status]}>{row.status}</Tag></td>
          </tr>
          {row.suggestion && <tr className="debrief-suggestion"><td colSpan={5}>
            <span className="t-label">Suggested question</span> “{row.suggestion}”
          </td></tr>}
        </tbody>)}
      </table></div>}
  </section>;
}
