import { useEffect, useRef, useState } from 'react';
import type { PatientAsset } from '../patientAssets';
import type { Persona } from '../personas';
import type { PatientVoice } from '../voice/types';
import { caseRequest, sessionPath, type EncounterTurn, type ExamInput, type ExamOption, type ExamRegion, type Session } from '../encounter/api';
import PatientModel, { type PatientModelHit } from '../components/PatientModel';
import { patientExpression } from '../encounter/patientExpression';
import NotesPanel from '../components/NotesPanel';
import FullscreenButton from '../components/FullscreenButton';
import { useExamAudio } from '../exam/useExamAudio';
import { recordedVitals, regionForHit } from '../exam/regions';
import '../exam/exam.css';

const regions = ['head', 'chest', 'abdomen', 'arms', 'legs'] as const;
const vitalLabels = [
  ['pulse', 'Pulse'], ['blood_pressure', 'Blood pressure'],
  ['oxygen', 'Oxygen saturation'], ['temperature', 'Temperature'],
] as const;

interface ExamScreenProps {
  session: Session | null;
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  /** Only mount the WebGL view while the exam tab is visible. */
  active: boolean;
  mock: boolean;
  notes: string;
  onNotesChange: (value: string) => void;
  onRefresh: () => void;
  onBack: () => void;
}

export default function ExamScreen({ session, voice, persona, asset, active, mock, notes, onNotesChange, onRefresh, onBack }: ExamScreenProps) {
  const [action, setAction] = useState('palpation');
  const [region, setRegion] = useState<ExamRegion | null>(null);
  const [options, setOptions] = useState<ExamOption[] | null>(null);
  const [optionsError, setOptionsError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reaction, setReaction] = useState<EncounterTurn | null>(null);
  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(null), 2000);
    return () => window.clearTimeout(timer);
  }, [reaction]);
  const pending = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const blocked = busy || voice.patientSpeaking || voice.studentSpeaking;
  const id = session?.session_id;
  const audio = useExamAudio(active);

  useEffect(() => {
    if (!id || !active) return;
    let current = true;
    setOptionsError('');
    caseRequest<{ options: ExamOption[] }>(`${sessionPath(id)}/exam-options`)
      .then(result => { if (current) setOptions(result.options); })
      .catch(e => { if (current) setOptionsError(e.message); });
    return () => { current = false; };
  }, [active, id, attempt]);

  const examine = async (input: ExamInput) => {
    if (!session || pending.current || blocked) return;
    pending.current = true; setBusy(true); setError('');
    const playback = audio.prepare();
    try {
      const result = await caseRequest<EncounterTurn>(`${sessionPath(session.session_id)}/exams`, input);
      setReaction(result);
      voice.sendExamReaction(session.session_id, result.reply);
      onRefresh();
      if (result.sound) void audio.play(result.sound, playback);
    } catch (e) { setError(`${e instanceof Error ? e.message : e} Refresh the findings before retrying if the request timed out.`); }
    finally { pending.current = false; setBusy(false); }
  };

  const hitPatient = (hit: PatientModelHit) => {
    if (!session || blocked) return;
    setRegion(regionForHit(hit));
    if (action === 'regional') return;
    void examine({
      asset: session.case.asset, point: hit.point, node: hit.node,
      ...(action === 'palpation' ? { action: 'palpation' } : { action: 'movement', maneuver: action }),
    });
  };

  const exams = session?.history.filter(turn => turn.kind === 'exam') ?? [];
  const vitals = recordedVitals(exams);
  const sounds = [...new Set(exams.flatMap(turn => turn.sound ? [turn.sound] : []))];
  const regionalOptions = options?.filter(option => option.region === region);
  const status = !session
    ? (mock ? 'The mock preview has no exam session.' : 'Start the interview to record exam findings.')
    : busy ? 'Examining…' : voice.patientSpeaking ? 'Patient speaking…' : voice.studentSpeaking ? 'Listening…'
    : action === 'regional' ? 'Click the patient to select a region.' : 'Click a surface to examine.';

  return <div className="workflow-screen exam-workspace" ref={panel}>
    <div className="station-heading">
      <div><span className="eyebrow">02 / EXAM</span><h1>Examine {session?.case.patient_name ?? persona.name}.</h1>
        <p>{persona.detail}. Use the region buttons to choose an exam. Clicking the model applies the selected examination action.</p></div>
      <button className="secondary" type="button" onClick={onBack}>Back to interview</button>
    </div>
    <section className="panel regional-exam" aria-labelledby="exam-region-heading">
      <h2 id="exam-region-heading">Body region</h2>
      <div className="exam-buttons" role="group" aria-label="Body region">
        {regions.map(item => <button key={item} type="button" className="secondary exam-region" disabled={!session || busy}
          aria-pressed={region === item} onClick={() => { setRegion(item); setAction('regional'); }}>
          {item[0].toUpperCase() + item.slice(1)}
        </button>)}
      </div>
      <label className="exam-mute"><input type="checkbox" checked={audio.muted} disabled={!session || !audio.available}
        onChange={event => audio.changeMute(event.target.checked)} /> Mute illustrations</label>
      {(!audio.available || audio.error) && <p className="exam-audio-status" role="status">
        {audio.error || 'Audio playback is unavailable in this browser.'}</p>}
      {optionsError ? <p role="alert" className="error-banner">{optionsError}
        <button type="button" onClick={() => setAttempt(attempt + 1)}>Retry exam options</button></p>
        : region && session && <div className="regional-actions" role="group" aria-label={`${region} exam actions`}>
          {regionalOptions?.length ? regionalOptions.map(option => <button key={option.id} type="button"
            className="secondary" disabled={blocked} onClick={() => void examine({
              action: 'regional', option_id: option.id, asset: session.case.asset,
            })}>{option.label}</button>)
            : <p role="status">{options ? 'No regional exams available.' : 'Loading exam actions…'}</p>}
        </div>}
    </section>
    <div className="exam-grid"><NotesPanel notes={notes} onNotesChange={onNotesChange} />
      <section className="panel exam-model-panel">
        <div className="panel-heading"><label>Examination action <select value={action} disabled={busy || !session}
          onChange={e => setAction(e.target.value)}>
          <option value="regional">Select body region</option><option value="palpation">Palpation</option>
          <option value="wrist_extension">Wrist extension</option><option value="ankle_inversion">Ankle inversion</option>
          <option value="overhead_raise">Overhead raise</option>
        </select></label><p className="exam-gesture">Drag to rotate.<br />Scroll or pinch to zoom.</p></div>
        {active && <PatientModel asset={asset} view="body" name={persona.name} expression={patientExpression(voice.status === 'live' ? voice.log : [], reaction?.reply.expression)}
          speaking={voice.patientSpeaking} onHit={session && !blocked ? hitPatient : undefined} />}
        <div className="panel-footer section-footer"><span role="status" aria-live="polite">{status}</span><FullscreenButton target={panel} label="examination" /></div>
      </section>
      <section className="panel"><div className="panel-heading"><h2>Findings</h2><button className="secondary" disabled={busy || !session} onClick={onRefresh}>Refresh</button></div>
        {error && <p className="error-banner" role="alert">{error}</p>}
        <div className="findings-list">
          <dl className="exam-vitals" aria-label="Recorded vital signs">{vitalLabels.map(([key, label]) =>
            <div key={key}><dt>{label}</dt><dd>{vitals[key]}</dd></div>)}</dl>
          {sounds.length > 0 && <section className="exam-sounds" aria-label="Sound illustrations">
            <h3>Synthesized sound illustrations</h3>
            <div className="exam-buttons">{sounds.map(sound => <button key={sound} type="button" className="secondary"
              disabled={audio.muted || !audio.available} onClick={() => void audio.play(sound)}>
              Replay {sound === 'heart' ? 'heart' : 'breath'} sounds</button>)}</div>
          </section>}
          {exams.length === 0 && <p>No examination actions yet.</p>}
          <div role="log" aria-label="Exam record">{exams.map(turn => {
            const actionLabel = (turn.maneuver || turn.action || 'Exam').replaceAll('_', ' ');
            const heading = [turn.side, turn.region].filter(Boolean).join(' ') + ' · ' + actionLabel;
            const entry = [heading, turn.finding, `Patient: “${turn.reply.text}”`].filter(Boolean).join('\n');
            return <article key={turn.sequence}>
              <h3>{heading}</h3>
              {turn.finding && <p className="exam-finding">{turn.finding}</p>}
              <blockquote><span>Patient</span>“{turn.reply.text}”</blockquote>
              <button className="text-button" type="button" onClick={() => onNotesChange(notes ? `${notes}\n${entry}` : entry)}>Add to notes</button>
            </article>;
          })}</div>
        </div>
      </section></div>
  </div>;
}
