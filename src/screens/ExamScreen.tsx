import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PatientAsset } from '../patientAssets';
import type { Persona } from '../personas';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { visibleText } from '../voice/visibleText';
import { caseRequest, sessionPath, type EncounterContext, type EncounterTurn, type ExamInput, type ExamOption, type ExamRegion, type Selection, type Session } from '../encounter/api';
import PatientModel, { type PatientModelHit, type PressHandlers } from '../components/PatientModel';
import CompanionBubble from '../components/CompanionBubble';
import { patientExpression, pendingQuestion } from '../encounter/patientExpression';
import { SceneDrawer } from '../v9/SceneShell';
import ExamPopover from '../exam/ExamPopover';
import { useExamAudio } from '../exam/useExamAudio';
import { MOVEMENTS, contactRegion, contactTitle, recordedVitals, regionForContact, type Contact } from '../exam/regions';
import { DEEP_AFTER_PAIN_MS, GRIP_REGIONS, OVERPRESS_MS, type PressLevel } from '../exam/palpation';
import type { ExamPressure } from '../encounter/api';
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
  live: boolean;
  notes: string;
  onNotesChange: (value: string) => void;
  onRefresh: () => void;
  onQuote(line: TranscriptLine): void;
  onFinish: () => void;
  onDiscussFindings(): void;
  findingsOpen: boolean;
  onFindingsOpenChange: (open: boolean) => void;
  /** The spot or exam the next question refers to. */
  reference: EncounterContext;
  onReference: (context: EncounterContext, automatic?: boolean) => void;
  children?: ReactNode;
}

export default function ExamScreen({ session, voice, persona, asset, active, mock, live, notes, onNotesChange, onRefresh, onQuote, onFinish, onDiscussFindings, findingsOpen, onFindingsOpenChange, reference, onReference, children }: ExamScreenProps) {
  const [hit, setHit] = useState<(PatientModelHit & { contact: Contact; anchor?: string }) | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const lastContact = useRef<{ point: number[]; node: string; time: number } | null>(null);
  const encounter = useRef(session);
  encounter.current = session;
  useEffect(() => () => { encounter.current = null; }, []);
  const [sites, setSites] = useState<Record<number, { region: ExamRegion; point?: PatientModelHit['point'] }>>({});
  const trigger = useRef<HTMLElement | null>(null);
  const [region, setRegion] = useState<ExamRegion | null>(null);
  const [options, setOptions] = useState<ExamOption[] | null>(null);
  const [optionsError, setOptionsError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reaction, setReaction] = useState<EncounterTurn | null>(null);
  const reacting = reaction !== null && voice.activeReply?.sequence === reaction.sequence;
  useEffect(() => {
    if (!reaction || reacting) return;
    const timer = window.setTimeout(() => setReaction(null), 2000);
    return () => window.clearTimeout(timer);
  }, [reaction, reacting]);
  const pending = useRef(false);
  // Choosing a spot or area stays open while the patient speaks; an exam waits until the reply has finished.
  const withdrawal = voice.withdrawal ?? session?.withdrawal;
  const selecting = Boolean(withdrawal) || busy || voice.studentSpeaking || Boolean(voice.waitingForReply);
  const blocked = selecting || voice.patientSpeaking || reacting;
  const id = session?.session_id;
  const audio = useExamAudio(active);
  // Press and hold: the press in progress, its firm exam once recorded, and when a tender spot reacted.
  const pressing = useRef<{ hit: PatientModelHit; spot: Contact; level: PressLevel; firm?: EncounterTurn | 'pending';
    reactedAt?: number; timer?: number; rough?: boolean } | null>(null);
  const [pullAway, setPullAway] = useState(0);
  useEffect(() => () => window.clearTimeout(pressing.current?.timer), []);
  const lastPatient = voice.status === 'live' ? voice.transcript.filter(line => line.speaker === 'patient').at(-1) : undefined;

  useLayoutEffect(() => {
    if (active && lastPatient?.caseSequence) voice.acknowledgeReply?.(lastPatient.caseSequence);
  }, [active, lastPatient, voice.acknowledgeReply]);

  useEffect(() => {
    if (!id || !active) return;
    let current = true;
    setOptionsError('');
    caseRequest<{ options: ExamOption[] }>(`${sessionPath(id, live)}/exam-options`)
      .then(result => { if (current) setOptions(result.options); })
      .catch(e => { if (current) setOptionsError(e.message); });
    return () => { current = false; };
  }, [active, id, live, attempt]);

  /**
   * Every contact is a versioned write: it carries the encounter revision and a request ID, so a retry after a
   * network failure cannot record the exam twice. The next spoken or typed question waits for it to settle.
   */
  const write = async <T,>(path: 'exams' | 'selections', input: object, apply: (result: T) => EncounterContext) => {
    if (!session || withdrawal || pending.current) return;
    const body = { ...input, revision: session.revision, request_id: crypto.randomUUID() };
    const stillCurrent = () => encounter.current?.session_id === session.session_id && encounter.current.revision === session.revision;
    const submit = async () => {
      if (pending.current || encounter.current?.withdrawal || !stillCurrent()) return;
      pending.current = true; setBusy(true); setError(''); setRetry(null);
      let complete: (value?: EncounterContext) => void = () => {};
      voice.waitForContact?.(new Promise(resolve => { complete = resolve; }));
      try {
        const result = await caseRequest<T>(`${sessionPath(session.session_id, live)}/${path}`, body);
        if (!stillCurrent()) return;
        const context = apply(result);
        onReference(context, path === 'exams');
        complete(context);
        onRefresh();
      } catch (e) {
        if (!stillCurrent()) return;
        setError(e instanceof Error ? e.message : 'The case service did not accept the exam.');
        if (e instanceof TypeError || (e instanceof Error && e.name === 'TimeoutError')) setRetry(() => () => void submit());
      } finally {
        complete();
        pending.current = false;
        if (stillCurrent()) setBusy(false);
      }
    };
    await submit();
  };

  const examine = (input: ExamInput & { point?: PatientModelHit['point'] }) => {
    if (!session || !region || blocked) return;
    const examRegion = region;
    const playback = audio.prepare();
    void write<EncounterTurn>('exams', input, result => {
      setSites(previous => ({ ...previous, [result.sequence]: { region: examRegion, point: input.point } }));
      setReaction(result);
      voice.sendExamReaction(session.session_id, result.reply, result.sequence);
      voice.noteExamTurn?.(session.session_id, result);
      if (result.sound) void audio.play(result.sound, playback);
      return { exam_event_id: result.event_id };
    });
  };

  const contact = (point: PatientModelHit) => ({ asset: session!.case.asset, protocol: asset.protocol, point: point.point, node: point.node });

  /** Record one stage of a press: the light touch, examination pressure, or pressing on after the pain. */
  const palpate = (press: NonNullable<typeof pressing.current>, pressure: ExamPressure, after?: string) => {
    if (!session) return;
    const examRegion = regionForContact(asset, press.hit, press.spot);
    const point = press.hit.point;
    const playback = audio.prepare();
    void write<EncounterTurn>('exams', { ...contact(press.hit), action: 'palpation', pressure, ...(after && { after }) }, result => {
      setSites(previous => ({ ...previous, [result.sequence]: { region: examRegion, point } }));
      setReaction(result);
      voice.sendExamReaction(session.session_id, result.reply, result.sequence);
      voice.noteExamTurn?.(session.session_id, result);
      if (result.sound) void audio.play(result.sound, playback);
      if (pressure === 'firm' && pressing.current === press) {
        press.firm = result;
        if (result.reply.pain_score) {
          // A tender spot reacted. Staying at examination pressure much longer is pressing on.
          press.reactedAt = performance.now();
          const grace = press.level === 'deep' ? DEEP_AFTER_PAIN_MS : press.level === 'firm' ? OVERPRESS_MS : undefined;
          if (grace !== undefined) press.timer = window.setTimeout(() => { if (pressing.current === press) pressOn(press); }, grace);
        }
      }
      if (result.rough) setPullAway(count => count + 1);
      return { exam_event_id: result.event_id };
    });
  };
  const pressOn = (press: NonNullable<typeof pressing.current>) => {
    if (press.rough || !press.firm || press.firm === 'pending' || !press.firm.event_id) return;
    press.rough = true;
    window.clearTimeout(press.timer);
    palpate(press, 'excessive', press.firm.event_id);
  };
  const pressHandlers: PressHandlers = {
    start: next => {
      if (!session || blocked || pending.current) return false;
      const spot = contactRegion(asset, next);
      lastContact.current = { ...next, time: performance.now() };
      setRegion(regionForContact(asset, next, spot));
      setHit({ ...next, contact: spot });
      trigger.current = document.activeElement as HTMLElement;
      pressing.current = { hit: next, spot, level: 'light' };
      return { grip: spot.side !== 'midline' && GRIP_REGIONS[spot.label] ? { side: spot.side, label: spot.label } : undefined };
    },
    level: level => {
      const press = pressing.current;
      if (!press) return;
      press.level = level;
      if (level !== 'light' && !press.firm) {
        press.firm = 'pending';
        palpate(press, 'firm');
      }
      if (level === 'deep' && press.reactedAt !== undefined && performance.now() - press.reactedAt >= DEEP_AFTER_PAIN_MS) pressOn(press);
      // Easing off after the reaction is what a clinician does: no pressing on. Pressing harder again restarts the clock.
      if (level === 'light' && press.reactedAt !== undefined) window.clearTimeout(press.timer);
      if (level === 'firm' && press.reactedAt !== undefined && !press.rough) {
        window.clearTimeout(press.timer);
        press.timer = window.setTimeout(() => { if (pressing.current === press) pressOn(press); }, OVERPRESS_MS);
      }
    },
    end: (peak, reason) => {
      const press = pressing.current;
      pressing.current = null;
      if (!press) return;
      window.clearTimeout(press.timer);
      // A press released before examination pressure is a light touch.
      if (!press.firm && reason === 'released' && peak === 'light') palpate(press, 'light');
    },
  };

  const askAboutSpot = () => {
    if (!session || !hit || selecting) return;
    void write<Selection>('selections', contact(hit), spot => {
      setSelection(spot);
      return { selection_id: spot.selection_id };
    });
  };

  const hitPatient = (next: PatientModelHit) => {
    if (!session || selecting) return;
    // A double click on the same spot is one contact.
    const now = performance.now();
    const previous = lastContact.current;
    if (previous?.node === next.node && now - previous.time < 350
      && Math.hypot(...next.point.map((value, index) => value - previous.point[index])) < .006) return;
    lastContact.current = { ...next, time: now };
    const spot = contactRegion(asset, next);
    setRegion(regionForContact(asset, next, spot));
    setHit({ ...next, contact: spot });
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
  // In a consultation, show the patient's latest line, whether it answered a question or reacted to an exam.
  // A live line follows its audio, so it may still be (partly) hidden; only fall back when there is no live line.
  const patientLine = lastPatient ? visibleText(lastPatient) : withdrawal?.closing_line ?? latest?.reply.text;
  const spot = selection ?? session?.selection ?? null;
  const referredExam = exams.find(turn => turn.event_id === reference.exam_event_id);
  const referenceText = referredExam ? `${[referredExam.side, referredExam.region].filter(Boolean).join(' ')} · ${(referredExam.maneuver || referredExam.action || 'exam').replaceAll('_', ' ')}`
    : reference.selection_id && spot ? contactTitle({ side: spot.side as Contact['side'], label: spot.region }) : '';
  const movement = hit ? MOVEMENTS[hit.contact.label] : undefined;
  const regionalResult = exams.filter(turn => (sites[turn.sequence]?.region ?? turn.region) === region).at(-1);
  const pins = exams.flatMap((turn, index) => {
    const point = sites[turn.sequence]?.point;
    return point ? [{ id: String(index + 1), label: [turn.side, turn.region].filter(Boolean).join(' '), point }] : [];
  });

  const expression = (!reaction ? voice.activeReply?.affect : undefined)
    ?? patientExpression(voice.status === 'live' ? voice.log : [], reaction?.reply, pendingQuestion(voice), persona.id);
  return <>
    <div className="exam-scene talk-scene" onKeyDown={event => {
      if (region && event.key === 'Escape' && !findingsOpen) closeActions();
    }}>
      <div className="exam-stage">
        <div className="exam-model-panel">
          <PatientModel asset={asset} view="body" name={persona.name} pins={pins}
            marker={reference.selection_id && spot?.selection_id === reference.selection_id ? spot.point : undefined}
            expression={expression}
            speaking={voice.patientSpeaking} onHit={session && !selecting ? hitPatient : undefined}
            onPress={session && !withdrawal ? pressHandlers : undefined} pullAway={pullAway} />
        </div>
        <div className="exam-summary">
          <p className="exam-hint t-label">{withdrawal ? 'Consultation ended' : 'Click to select, hold to palpate, or right-click and drag to pan'}</p>
          <dl className="exam-vitals" aria-label="Recorded vital signs">{vitalLabels.map(([key, label]) =>
            <div key={key}><dt className="t-label">{label}</dt>
              <dd className={vitals[key] ? 'exam-reading' : 't-label'}>{vitals[key] ?? 'No reading'}</dd></div>)}</dl>
        </div>
        <div className="exam-selection">
          <div className="exam-areas" role="group" aria-label="Body areas">
            {regions.map(item => <button key={item} type="button" disabled={!session || selecting}
              aria-expanded={region === item} onClick={event => {
                trigger.current = event.currentTarget;
                setHit(null);
                setRegion(region === item && !hit ? null : item);
              }}>{item[0].toUpperCase() + item.slice(1)}</button>)}
          </div>
          {region && session && !withdrawal && <ExamPopover region={region} spot={hit ? contactTitle(hit.contact) : undefined}
            movement={movement} disabled={blocked} selectDisabled={selecting}
            movementId={regionalResult?.action === 'movement' && (!hit ||
              (hit.contact.side === regionalResult.side && hit.contact.label === regionalResult.region)) ? regionalResult.event_id : undefined}
            onSpeak={voice.status !== 'live' ? undefined : (text, movementId) => {
              try {
                if (movementId) onReference({ exam_event_id: movementId }, true);
                voice.sendText(text);
                setError('');
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Wait for the current reply before speaking.');
              }
            }}
            options={options?.filter(option => option.region === region) ?? []} result={regionalResult}
            onOption={option_id => examine({ action: 'regional', option_id, asset: session.case.asset })}
            onPointExam={(isMovement, pressure) => hit && examine({
              ...contact(hit), action: isMovement ? 'movement' : 'palpation', maneuver: isMovement ? movement?.maneuver : undefined,
              ...(!isMovement && pressure && { pressure }),
            })}
            onAskSpot={askAboutSpot}
            spots={asset.regions.filter(anchor => regionForContact(asset, anchor) === region)}
            spotId={hit?.anchor ?? ''}
            onSpot={id => {
              const anchor = asset.regions.find(item => item.id === id);
              setHit(anchor ? { point: anchor.point, node: anchor.node, anchor: anchor.id, contact: contactRegion(asset, anchor) } : null);
            }}
            onClose={closeActions}>
            {optionsError ? <div className="error-banner" role="alert">{optionsError}
              <button type="button" onClick={() => setAttempt(attempt + 1)}>Retry exam options</button></div>
              : !options ? <p role="status">Loading exam actions…</p> : null}
          </ExamPopover>}
        </div>
      </div>
      <div className="scene-dialogue exam-dialogue">
        {active && voice.status === 'live' && <CompanionBubble transcript={voice.transcript} onQuote={onQuote} />}
        <div className="scene-card">
          <div className="scene-nametag"><h1>{session?.case.patient_name ?? persona.name}</h1><span>{withdrawal ? 'Consultation ended' : 'Responding to the exam'}</span></div>
          {error && <div role="alert" className="error-banner">{error}{retry && <button type="button" onClick={retry}>Retry exam action</button>}</div>}
          {referenceText && <p className="exam-reference t-label" role="status">Next question refers to: {referenceText}
            <button type="button" className="text-button" disabled={busy} onClick={() => onReference({})}>Clear exam reference</button></p>}
          <div className="scene-turn">
            <div className="exam-exchange">
              {active && session && <div className="exam-expression" hidden={expression === 'neutral'}>
                <PatientModel asset={asset} view="face" name={persona.name} expression={expression}
                  speaking={voice.patientSpeaking} />
              </div>}
              <div aria-live="polite">{patientLine ? <p className="exam-reply">“{patientLine}”</p>
                : <p>{session ? 'No examination actions yet.' : mock ? 'The mock preview has no exam session.' : 'Start the interview to record exam findings.'}</p>}
              </div>
            </div>
            {children}
            <div className="plan-actions">
              {session?.history.some(turn => turn.kind === 'exam') && !withdrawal && voice.status === 'live' &&
                <button type="button" className="primary" disabled={busy || voice.studentSpeaking || voice.waitingForReply}
                  onClick={onDiscussFindings}>Discuss findings and prescribe</button>}
              <button type="button" className="secondary"
              disabled={!session || busy || voice.studentSpeaking || voice.waitingForReply}
              onClick={() => { if (!pending.current) onFinish(); }}>Finish check-up</button></div>
          </div>
        </div>
      </div>
    </div>
    {findingsOpen && <SceneDrawer open title="Exam findings" active="findings" onActive={() => onFindingsOpenChange(true)}
      onClose={() => onFindingsOpenChange(false)} tabs={[{ id: 'findings', label: 'Exam findings', panel:
        <div className="findings-list">
          <button className="secondary" type="button" disabled={busy || !session} onClick={onRefresh}>Refresh findings</button>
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
            const actionLabel = (turn.maneuver || turn.action || 'Exam').replaceAll('_', ' ')
              + (turn.pressure === 'light' ? ' · light touch' : turn.pressure === 'excessive' ? ' · pressed on after pain' : '');
            const heading = [turn.side, turn.region].filter(Boolean).join(' ') + ' · ' + actionLabel;
            const entry = [heading, turn.finding, `Patient: “${turn.reply.text}”`].filter(Boolean).join('\n');
            return <article key={turn.sequence}>
              <h3>{heading}</h3>
              {turn.finding && <p className="exam-finding">{turn.finding}</p>}
              <blockquote><span className="t-label">Patient</span>“{turn.reply.text}”</blockquote>
              <button className="text-button" type="button" disabled={busy} aria-pressed={reference.exam_event_id === turn.event_id}
                onClick={() => onReference({ exam_event_id: turn.event_id })}>Ask about this exam</button>
              <button className="text-button" type="button" onClick={() => onNotesChange(notes ? `${notes}\n${entry}` : entry)}>Add to notes</button>
            </article>;
          })}</div>
        </div> }]} />}
  </>;
}
