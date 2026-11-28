import type { ResultsReport } from '../encounter/api';
import './results.css';

/**
 * What the student holds when they go back in: the imaging report. The patient has not seen it, and the patient
 * engine never states it, so the student has to find the words.
 */
export default function ResultsBrief({ report, patientName }: { report: ResultsReport; patientName: string }) {
  return <aside className="results-brief" aria-label="Imaging result to give the patient">
    <span className="t-label">Result is back · {patientName} has not heard it yet</span>
    <h2>{report.test}</h2>
    <p className="results-finding">{report.finding}</p>
    <details>
      <summary>Breaking the news: SPIKES</summary>
      <ol>
        <li><strong>Setting</strong>: a good moment, the patient comfortable.</li>
        <li><strong>Perception</strong>: ask what they already understand.</li>
        <li><strong>Invitation</strong>: ask how much they want to know.</li>
        <li><strong>Knowledge</strong>: a warning shot, then plain words, no jargon.</li>
        <li><strong>Emotions</strong>: respond to their reaction before the facts.</li>
        <li><strong>Strategy and summary</strong>: a plan that meets their worry, then check understanding.</li>
      </ol>
    </details>
  </aside>;
}
