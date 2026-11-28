import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PatientAsset } from '../patientAssets';
import type { Persona } from '../personas';
import type { PatientVoice } from '../voice/types';
import { caseRequest, sessionPath, type EncounterTurn, type ExamInput, type ExamOption, type ExamRegion, type Session } from '../encounter/api';
import PatientModel, { type PatientModelHit } from '../components/PatientModel';
import { patientExpression } from '../encounter/patientExpression';
import { SceneDrawer } from '../v9/SceneShell';
import ExamPopover from '../exam/ExamPopover';
import { useExamAudio } from '../exam/useExamAudio';
import { recordedVitals, regionForHit } from '../exam/regions';
import '../exam/exam.css';

const regions = ['head', 'chest', 'abdomen', 'arms', 'legs'] as const;
const vitalLabels = [
  ['pulse', 'Pulse'], ['blood_pressure', 'Blood pressure'],
  ['oxygen', 'SpO₂'], ['temperature', 'Temperature'],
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
  findingsOpen: boolean;
  onFindingsOpenChange: (open: boolean) => void;
  children?: ReactNode;
}

export default function ExamScreen({ session, voice, persona, asset, active, mock, notes, onNotesChange, onRefresh, findingsOpen, onFindingsOpenChange, children }: ExamScreenProps) {
  const [hit, setHit] = useState<PatientModelHit | null>(null);
  const [sites, setSites] = useState<Record<number, { region: ExamRegion; point?: PatientModelHit['point'] }>>({});
  const trigger = useRef<HTMLElement | null>(null);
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

  const examine = async (input: ExamInput & { point?: PatientModelHit['point'] }) => {
    if (!session || !region || pending.current || blocked) return;
    pending.current = true; setBusy(true); setError('');
    const playback = audio.prepare();
    try {
      const result = await caseRequest<EncounterTurn>(`${sessionPath(session.session_id)}/exams`, input);
      setSites(previous => ({ ...previous, [result.sequence]: { region, point: input.point } }));
      setReaction(result);
      voice.sendExamReaction(session.session_id, result.reply);
      onRefresh();
      if (result.sound) void audio.play(result.sound, playback);
    } catch (e) { setError(`${e instanceof Error ? e.message : e} Refresh the findings before retrying if the request timed out.`); }
    finally { pending.current = false; setBusy(false); }
  };

  const hitPatient = (next: PatientModelHit) => {
    if (!session || blocked) return;
    setRegion(regionForHit(next));
    setHit(next);
    trigger.current = document.activeElement as HTMLElement;
  };
  const closeActions = () => {
    setRegion(null);
    setHit(null);
    trigger.current?.focus();
  };

  if (!active) return null;
  const exams = session?.history.filter(turn => turn.kind === 'exam') ?? [];
  const vitals = recordedVitals(exams);
  const sounds = [...new Set(exams.flatMap(turn => turn.sound ? [turn.sound] : []))];
  const latest = reaction ?? exams.at(-1);
  const regionalResult = exams.filter(turn => (sites[turn.sequence]?.region ?? turn.region) === region).at(-1);
  const pins = exams.flatMap((turn, index) => {
    const point = sites[turn.sequence]?.point;
    return point ? [{ id: String(index + 1), label: [turn.side, turn.region].filter(Boolean).join(' '), point }] : [];
  });

  return <>
    <div className="exam-scene talk-scene" onKeyDown={event => {
      if (region && event.key === 'Escape' && !findingsOpen) closeActions();
    }}>
      <div className="exam-stage">
        <div className="exam-model-panel">
          <PatientModel asset={asset} view="body" name={persona.name} pins={pins}
            expression={patientExpression(voice.status === 'live' ? voice.log : [], reaction?.reply.expression)}
            speaking={voice.patientSpeaking} onHit={session && !blocked ? hitPatient : undefined} />
        </div>
        <div className="exam-summary">
          <p className="exam-hint t-label">Select a body area to examine</p>
          <dl className="exam-vitals" aria-label="Recorded vital signs">{vitalLabels.map(([key, label]) =>
            <div key={key}><dt className="t-label">{label}</dt>
              <dd className={vitals[key] ? 'exam-reading' : 't-label'}>{vitals[key] ?? 'No reading'}</dd></div>)}</dl>
        </div>
        <div className="exam-selection">
          <div className="exam-areas" role="group" aria-label="Body areas">
            {regions.map(item => <button key={item} type="button" disabled={!session || blocked}
              aria-expanded={region === item} onClick={event => {
                trigger.current = event.currentTarget;
                setHit(null);
                setRegion(region === item && !hit ? null : item);
              }}>{item[0].toUpperCase() + item.slice(1)}</button>)}
          </div>
          {region && session && <ExamPopover region={region} hit={hit} disabled={blocked}
            options={options?.filter(option => option.region === region) ?? []} result={regionalResult}
            onOption={option_id => void examine({ action: 'regional', option_id, asset: session.case.asset })}
            onPointExam={(site, maneuver) => void examine({
              ...site, asset: session.case.asset, action: maneuver ? 'movement' : 'palpation', maneuver,
            })}
            onClose={closeActions}>
            {optionsError ? <div className="error-banner" role="alert">{optionsError}
              <button type="button" onClick={() => setAttempt(attempt + 1)}>Retry exam options</button></div>
              : !options ? <p role="status">Loading exam actions…</p> : null}
          </ExamPopover>}
        </div>
      </div>
      <div className="scene-dialogue exam-dialogue">
        <div className="scene-card">
          <div className="scene-nametag"><h1>{session?.case.patient_name ?? persona.name}</h1><span>Responding to the exam</span></div>
          {error && <p role="alert" className="error-banner">{error}</p>}
          <div className="scene-turn">
            <div aria-live="polite">{latest ? <p className="exam-reply">“{latest.reply.text}”</p>
              : <p>{session ? 'No examination actions yet.' : mock ? 'The mock preview has no exam session.' : 'Start the interview to record exam findings.'}</p>}
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>
    {findingsOpen && <SceneDrawer open title="Exam findings" active="findings" onActive={() => onFindingsOpenChange(true)}
      onClose={() => onFindingsOpenChange(false)} tabs={[{ id: 'findings', label: 'Exam findings', panel:
        <div className="findings-list">
          <button className="secondary" type="button" disabled={busy || !session} onClick={onRefresh}>Refresh</button>
          <label className="exam-mute"><input type="checkbox" checked={audio.muted} disabled={!session || !audio.available}
            onChange={event => audio.changeMute(event.target.checked)} /> Mute illustrations</label>
          {(!audio.available || audio.error) && <p role="status">{audio.error || 'Audio playback is unavailable in this browser.'}</p>}
          {sounds.length > 0 && <section className="exam-sounds" aria-label="Sound illustrations">
            <h3>Synthesized sound illustrations</h3>
            {sounds.map(sound => <button key={sound} type="button" className="secondary"
              disabled={audio.muted || !audio.available} onClick={() => void audio.play(sound)}>
              Replay {sound === 'heart' ? 'heart' : 'breath'} sounds</button>)}
          </section>}
          {exams.length === 0 && <p>No examination actions yet.</p>}
          <div role="log" aria-label="Exam record">{exams.map(turn => {
            const actionLabel = (turn.maneuver || turn.action || 'Exam').replaceAll('_', ' ');
            const heading = [turn.side, turn.region].filter(Boolean).join(' ') + ' · ' + actionLabel;
            const entry = [heading, turn.finding, `Patient: “${turn.reply.text}”`].filter(Boolean).join('\n');
            return <article key={turn.sequence}>
              <h3>{heading}</h3>
              {turn.finding && <p className="exam-finding">{turn.finding}</p>}
              <blockquote><span className="t-label">Patient</span>“{turn.reply.text}”</blockquote>
              <button className="text-button" type="button" onClick={() => onNotesChange(notes ? `${notes}\n${entry}` : entry)}>Add to notes</button>
            </article>;
          })}</div>
        </div> }]} />}
  </>;
}
