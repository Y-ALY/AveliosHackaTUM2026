import { useEffect, useRef, useState, type FormEvent } from 'react';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import type { PatientAffect } from '../../shared/patient-affect.js';
import { RESULTS_VISITS, checklist, react } from './resultsVisit.js';

type Line = { speaker: 'student' | 'patient'; text: string };

/** Breaking news: the patient comes back for test results and the student explains them. */
export default function ResultsVisit({ caseId, patientName, speechBase }: { caseId: string; patientName: string; speechBase?: string }) {
  const visit = Object.hasOwn(RESULTS_VISITS, caseId) ? RESULTS_VISITS[caseId] : undefined;
  const asset = getPatientAsset(caseId);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const player = audio.current;
    return () => player?.pause();
  }, []);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState('');
  const [affect, setAffect] = useState<PatientAffect>('guarded');
  const [finished, setFinished] = useState(false);
  if (!visit) return null;
  const first = patientName.split(' ')[0];
  const said = lines.filter(line => line.speaker === 'student').map(line => line.text);
  const result = checklist(visit, said);

  function speak(key: string) {
    const player = audio.current;
    if (!player || !speechBase) return;
    player.src = speechBase + key;
    void player.play().catch(() => {});
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || finished) return;
    const reaction = react(visit!, [...said, text]);
    setLines(items => [...items, { speaker: 'student', text }, { speaker: 'patient', text: reaction.line }]);
    setAffect(reaction.affect);
    setDraft('');
    speak(reaction.key);
  }

  function restart() {
    setLines([{ speaker: 'patient', text: visit!.opening }]);
    setAffect('guarded');
    setFinished(false);
    setDraft('');
    speak('opening');
  }

  return <section id="debrief-results-visit" className="results-visit" aria-labelledby="results-visit-title">
    {speechBase && <audio ref={audio} />}
    <div className="results-visit-head">
      <div>
        <h2 id="results-visit-title">Results visit</h2>
        <p>Practice explaining the {visit.test} result to {first} in a follow-up visit. Review your conversation with a SPIKES-informed checklist afterward.</p>
      </div>
      {!open && <button type="button" className="primary" onClick={() => { setOpen(true); restart(); }}>Start results visit</button>}
    </div>
    {open && <div className="results-visit-body">
      <div className="results-visit-patient">
        {asset && <PatientModel asset={asset} view="face" name={patientName} expression={affect} />}
      </div>
      <div className="results-visit-talk">
        <p className="results-visit-key"><strong>Result to explain</strong> {visit.summary}</p>
        <ol className="results-visit-lines" aria-live="polite">
          {lines.map((line, index) => <li key={index} className={`transcript-line ${line.speaker}`}>
            <span className="speaker">{line.speaker === 'student' ? 'You' : first}</span>{line.text}
          </li>)}
        </ol>
        {!finished ? <form className="results-visit-form" onSubmit={send}>
          <label htmlFor="results-visit-input" className="visually-hidden">What you say to {first}</label>
          <input id="results-visit-input" value={draft} onChange={event => setDraft(event.target.value)} maxLength={1000}
            placeholder={`Talk to ${first}…`} autoComplete="off" />
          <button type="submit" className="primary" disabled={!draft.trim()}>Say it</button>
          <button type="button" className="secondary" disabled={!said.length} onClick={() => { audio.current?.pause(); setFinished(true); }}>Finish visit</button>
        </form> : <div className="results-visit-score">
          <h3>Breaking news checklist · {result.score} of {result.total}</h3>
          <ul>{result.items.map(item => <li key={item.id} data-done={item.done}>
            <span aria-hidden="true">{item.done ? '✓' : '✗'}</span>{item.label}<span className="visually-hidden">{item.done ? ', done' : ', missed'}</span>
          </li>)}</ul>
          <button type="button" className="secondary" onClick={restart}>Try again</button>
        </div>}
      </div>
    </div>}
  </section>;
}
