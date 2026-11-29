import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { caseRequest, CaseRequestError, type CaseSummary } from '../encounter/api';
import type { HiddenCue } from '../encounter/evaluation';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import { personas } from '../personas';
import GrowingTextarea from './GrowingTextarea';
import './teaching.css';

type PatientBody = 'female' | 'male';

interface BuilderOptions {
  topics: string[];
  exams: { id: string; label: string; region: string }[];
  symptom_patterns: { id: string; diagnosis: string; source_name: string; source_url: string; areas: Record<string, string> }[];
  personalities: { id: string; label: string; personality: string }[];
  companion_personalities: { id: string; label: string; description: string }[];
  model_bodies: Partial<Record<string, PatientBody>>;
  anatomy_examples: Record<PatientBody, Record<string, string>>;
}

const topicLabel = (key: string) => key.replaceAll('_', ' ');
const PAIN_AT_REST = ['0 – no pain at rest', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10 – worst imaginable'];
const INTERVIEW_STEP = 2;
export const teachingError = (error: Error) => error instanceof CaseRequestError && error.status === 404
  ? 'Teacher mode needs the current case service. Restart the dev servers with npm run dev, then retry.'
  : error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
    ? 'The case service is not reachable. Start it with npm run dev (or npm run dev:case), then select Retry.'
    : error.message;
const caseLink = (id: string, preview = false) =>
  `/${preview ? 'teacher' : 'student'}?engine=local&patient=${encodeURIComponent(id)}${preview ? '&teacherPreview=1' : ''}`;

const BUILDER_STEPS = ['Patient profile', 'Condition', 'Interview responses', 'Examination findings', 'Companion'] as const;

export default function CaseBuilder() {
  const [options, setOptions] = useState<BuilderOptions>();
  const [connectionError, setConnectionError] = useState('');
  const [catalog, setCatalog] = useState<CaseSummary[]>([]);
  const [model, setModel] = useState<string>(personas[0].id);
  const [patientName, setPatientName] = useState('');
  const [nationality, setNationality] = useState('');
  const [gender, setGender] = useState('');
  const [anatomy, setAnatomy] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [diagnosisExample, setDiagnosisExample] = useState('');
  const [personalityChoice, setPersonalityChoice] = useState<string | null>(null);
  const [customPersonality, setCustomPersonality] = useState('');
  const [customStyle, setCustomStyle] = useState('direct');
  const [hasCompanion, setHasCompanion] = useState(false);
  const [companionPersonality, setCompanionPersonality] = useState('supportive');
  const [companionTopic, setCompanionTopic] = useState('');
  /** Randomise persona (AGENTS.md): a fresh card the teacher can preview, edit, reroll and save. It varies how much the
   * patient says, how nervous they sound and how readily they volunteer what they may share. */
  function randomisePersona() {
    const pick = <T,>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)];
    const styles = ['direct', 'reserved', 'anxious', 'talkative'].filter(item => item !== customStyle);
    const tone = ['Relaxed and matter-of-fact.', 'A little nervous but willing to talk.', 'Warm and quietly humorous.',
      'Tense and keen to get it over with.', 'Calm, polite and a bit formal.'];
    const detail = ['Waits to be asked about details.', 'Volunteers a brief relevant detail when it helps.',
      'Gives short answers until the student shows interest.', 'Talks around the question before getting to the point.'];
    setPersonalityChoice('');
    setCustomStyle(pick(styles));
    setCustomPersonality(`${pick(tone)} ${pick(detail)}`);
  }
  const [view, setView] = useState<'face' | 'body'>('body');
  const [history, setHistory] = useState<string[]>([]);
  const [cueIds, setCueIds] = useState<string[]>([]);
  const [interviewError, setInterviewError] = useState(false);
  const [exams, setExams] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [published, setPublished] = useState<CaseSummary>();
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(0);
  const [nextStep, setNextStep] = useState<number | null>(null);
  const stepViewport = useRef<HTMLDivElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const interviewErrorMessage = useRef<HTMLParagraphElement>(null);
  const previousStep = useRef(step);
  const lastStep = step === BUILDER_STEPS.length - 1;

  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    if (stepViewport.current) stepViewport.current.scrollTop = 0;
    stepHeading.current?.focus();
  }, [step]);

  useLayoutEffect(() => {
    if (interviewError && step === INTERVIEW_STEP) interviewErrorMessage.current?.focus();
  }, [interviewError, step]);

  function loadBuilder() {
    setConnectionError('');
    void Promise.all([
      caseRequest<BuilderOptions>('/api/v1/teaching/builder'),
      caseRequest<CaseSummary[]>('/api/v1/cases'),
    ]).then(([builder, cases]) => {
      if (!Array.isArray(builder.symptom_patterns) || !Array.isArray(builder.personalities)
        || !Array.isArray(builder.companion_personalities) || !builder.model_bodies || !builder.anatomy_examples) {
        setOptions(undefined);
        setConnectionError('Case authoring needs the current case service. Restart the dev servers with npm run dev, then retry.');
        return;
      }
      setOptions(builder);
      setCatalog(cases.filter(item => item.id.startsWith('custom-')));
    }, e => setConnectionError(teachingError(e)));
  }
  useEffect(loadBuilder, []);
  const asset = getPatientAsset(model);
  const body = gender === 'Woman' ? 'female' : gender === 'Man' ? 'male' : options?.model_bodies[model];
  const anatomyExamples = body ? options?.anatomy_examples[body] : undefined;
  const chosenExample = anatomyExamples?.[anatomy];
  const personalityPresets = options?.personalities ?? [];
  const personalityId = personalityChoice ?? personalityPresets[0]?.id ?? '';
  const selectedPersonality = personalityPresets.find(preset => preset.id === personalityId);
  const personalityText = selectedPersonality?.personality ?? customPersonality.trim();
  const guestPersonalities = options?.companion_personalities ?? [];
  const companionFact = companionTopic === 'chief_complaint' || history.includes(companionTopic) ? companionTopic : '';
  const patterns = options?.symptom_patterns ?? [];
  const symptomPattern = patterns.find(item => item.diagnosis.toLowerCase() === diagnosis.trim().toLowerCase());
  const patientDetails = [gender.trim(), nationality.trim()].filter(Boolean).join(' · ');

  useEffect(() => {
    if (!options) return;
    if (anatomy && !chosenExample) setAnatomy('');
    if (diagnosisExample && !anatomyExamples?.[diagnosisExample]) {
      setDiagnosisExample('');
      setDiagnosis('');
    }
  }, [options, anatomy, chosenExample, anatomyExamples, diagnosisExample]);

  function updateDiagnosis(value: string) {
    setDiagnosisExample('');
    setDiagnosis(value);
  }

  function goToStep(target: number) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setStep(target);
    else setNextStep(target);
  }

  async function advanceOrPublish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (nextStep !== null || saving) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const includeCompanion = hasCompanion && submitter?.value !== 'skip-companion';
    const invalid = lastStep && !includeCompanion ? null : stepViewport.current?.querySelector<HTMLInputElement>(
      '.teacher-step:not([hidden]) :is(input, select, textarea):invalid',
    );
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    if (step < INTERVIEW_STEP) {
      goToStep(step + 1);
      return;
    }
    const data = new FormData(form);
    const optionalFields = (keys: string[], prefix: string) => Object.fromEntries(keys.flatMap(key => {
      const value = String(data.get(prefix + key) ?? '').trim();
      return value ? [[key, value]] : [];
    }));
    const responses = optionalFields(history, 'history-');
    if (step === INTERVIEW_STEP) {
      if (cueIds.length === 1) {
        setError('Add a second hidden cue or remove the first to publish without cues.');
        return;
      }
      setError('');
      if (!Object.keys(responses).length) {
        setInterviewError(true);
        interviewErrorMessage.current?.focus();
        return;
      }
      setInterviewError(false);
      goToStep(step + 1);
      return;
    }
    if (!lastStep) {
      goToStep(step + 1);
      return;
    }
    if (!options) return;
    if (includeCompanion && companionFact && companionFact !== 'chief_complaint' && !responses[companionFact]) {
      setError('Write a patient response for the fact the companion can share.');
      return;
    }
    const symptomOnset = String(data.get('symptom_onset') ?? '');
    const symptomAreas = data.getAll('symptom_area_ids');
    let opening = String(data.get('opening')).trim();
    let complaint = String(data.get('complaint')).trim();
    const hiddenCues: HiddenCue[] = cueIds.map(id => {
      const trigger = String(data.get(id + '-trigger')).trim();
      const source = String(data.get(id + '-source'));
      const append = (answer: string) => answer.includes(trigger) ? answer : [answer, trigger].filter(Boolean).join(' ');
      if (source === 'opening') opening = append(opening);
      else if (source === 'chief_complaint') complaint = append(complaint);
      else if (source !== 'existing') responses[source] = append(responses[source] ?? '');
      return { id, trigger, cue_type: data.get(id + '-type') as HiddenCue['cue_type'],
        expected_follow_up: String(data.get(id + '-follow-up')).trim() };
    });
    setError('');
    setSaving(true);
    try {
      const result = await caseRequest<CaseSummary>('/api/v1/teaching/cases', {
        ...Object.fromEntries(['patient_name', 'title', 'template_id'].map(key => [key, String(data.get(key)).trim()])),
        opening, complaint, hidden_cues: hiddenCues,
        diagnosis: diagnosis.trim(),
        anatomy_example: diagnosisExample || null,
        nationality: nationality.trim() || null,
        gender: gender.trim() || null,
        clinical_context: String(data.get('clinical_context')).trim() || null,
        symptom_onset: symptomOnset || null,
        symptom_onset_time: data.get('symptom_onset_time') || null,
        onset_precision: data.get('onset_precision'),
        symptom_pattern: symptomPattern?.id ?? null,
        symptom_area_ids: symptomAreas,
        symptom_area_mode: data.get('symptom_area_mode') ?? 'all',
        ...(selectedPersonality
          ? { personality_preset: selectedPersonality.id }
          : { personality: customPersonality.trim() || null, style: customStyle }),
        age: Number(data.get('age')),
        resting_pain: Number(data.get('resting_pain')),
        history: responses,
        companion: includeCompanion ? {
          name: String(data.get('companion_name')).trim(),
          relation: String(data.get('companion_relation')).trim(),
          personality: companionPersonality,
          observation: companionFact ? {
            fact_id: companionFact,
            text: String(data.get('companion_observation')).trim(),
          } : null,
        } : null,
        expected_facts: [
          'chief_complaint',
          ...history.filter(key => key in responses && data.has('expected-' + key)),
          ...(symptomOnset && data.has('expected-onset') ? ['timing'] : []),
          ...(symptomAreas.length && data.has('expected-areas') ? ['location'] : []),
        ],
        regional_findings: optionalFields(exams, 'exam-'),
        measurements: optionalFields(['pulse', 'blood_pressure', 'oxygen', 'temperature'], 'vital-'),
      });
      setCatalog(items => [...items, result]);
      setPublished(result);
      form.reset();
      setModel(personas[0].id);
      setPatientName('');
      setNationality('');
      setGender('');
      setAnatomy('');
      setDiagnosis('');
      setDiagnosisExample('');
      setPersonalityChoice(null);
      setCustomPersonality('');
      setCustomStyle('direct');
      setHasCompanion(false);
      setCompanionPersonality('supportive');
      setCompanionTopic('');
      setHistory([]);
      setCueIds([]);
      setInterviewError(false);
      setExams([]);
      setStep(0);
    } catch (e) {
      setError(e instanceof Error ? teachingError(e) : 'Unable to publish the case.');
    } finally {
      setSaving(false);
    }
  }

  return <div className="teacher-builder">
    <div className="teacher-builder-workspace">
    <section className="teacher-panel teacher-model-panel" aria-labelledby="builder-preview-title">
      <div className="teacher-row">
        <h2 id="builder-preview-title">Patient preview</h2>
        <div className="teacher-view-controls" role="group" aria-label="Model view">
          <button className="secondary" type="button" aria-pressed={view === 'body'} onClick={() => setView('body')}>Full body</button>
          <button className="secondary" type="button" aria-pressed={view === 'face'} onClick={() => setView('face')}>Face</button>
        </div>
      </div>
      <div className="teacher-model-stage">{asset && <PatientModel asset={asset} name={patientName.trim() || 'the draft patient'} view={view} />}</div>
      <div className="teacher-model-caption">
        <strong>{patientName.trim() || 'Unnamed patient'}</strong>
        {patientDetails && <span>{patientDetails}</span>}
        {personalityText && <p className="teacher-verbatim">{personalityText}</p>}
      </div>
    </section>
    <section className="teacher-panel teacher-builder-editor" aria-labelledby="new-case">
      <h2 id="new-case">Create a patient case</h2>
      {connectionError && <div className="teacher-builder-notice">
        <p role="alert">{connectionError} You can keep working on the draft here.</p>
        <button className="secondary" type="button" onClick={loadBuilder}>Retry connection</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {published && <p role="status">{published.patient_name} is available in Student mode.</p>}
      <form onSubmit={advanceOrPublish} noValidate>
        <ol className="teacher-step-progress" aria-label="Case builder steps" role="list">
          {BUILDER_STEPS.map((label, index) => <li key={label}
            aria-current={index === step ? 'step' : undefined} data-complete={index < step}>
            <span className="teacher-step-number" aria-hidden="true">{index < step ? '✓' : index + 1}</span>
            <span>{label}{label === 'Companion' && <small className="teacher-step-optional">Optional</small>}
              {index < step && <span className="teacher-step-status">Completed</span>}</span>
          </li>)}
        </ol>
        <div className="teacher-step-header">
          <h3 tabIndex={-1} ref={stepHeading} id="teacher-step-title">{BUILDER_STEPS[step]}</h3>
          <span className="t-label">Step {step + 1} of {BUILDER_STEPS.length}</span>
        </div>
        <div className="teacher-step-viewport" ref={stepViewport} aria-labelledby="teacher-step-title"
          data-transition={nextStep === null ? 'in' : 'out'} inert={nextStep !== null}
          onAnimationEnd={event => {
            if (event.target !== event.currentTarget || event.animationName !== 'teacher-step-out' || nextStep === null) return;
            setStep(nextStep);
            setNextStep(null);
          }}>
        <fieldset disabled={saving} hidden={step !== 0} className="teacher-form teacher-step teacher-profile" aria-label="Patient profile">
          <label className="teacher-field">Patient name<input name="patient_name" value={patientName} onChange={event => setPatientName(event.target.value)} required maxLength={160} /></label>
          <label className="teacher-field">Nationality<input name="nationality" value={nationality} onChange={event => setNationality(event.target.value)} maxLength={160} placeholder="Optional" /></label>
          <label className="teacher-field">Gender identity
            <select name="gender" value={gender} onChange={event => setGender(event.target.value)}>
              <option value="">Not specified</option>
              <option>Woman</option>
              <option>Man</option>
              <option>Nonbinary</option>
              <option>Another gender identity</option>
            </select>
          </label>
          <label className="teacher-field">Age<input name="age" type="number" min={18} max={120} defaultValue={35} required /></label>
          <label className="teacher-field">3D body model<select name="template_id" value={model} onChange={event => setModel(event.target.value)}>
            {personas.map(template => <option value={template.id} key={template.id}>{template.name} model</option>)}
          </select></label>
          <div className="teacher-field">
            <label htmlFor="teacher-personality">Personality</label>
            <select id="teacher-personality" value={selectedPersonality?.id ?? ''}
              aria-describedby={selectedPersonality ? 'teacher-personality-description' : undefined}
              onChange={event => setPersonalityChoice(event.target.value)}>
              {personalityPresets.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              <option value="">Other (write your own)</option>
            </select>
            <button type="button" className="secondary teacher-randomise" onClick={randomisePersona}>Randomise persona</button>
          </div>
          {selectedPersonality
            ? <p className="teacher-wide teacher-personality-description" id="teacher-personality-description">{selectedPersonality.personality}</p>
            : <>
              <label className="teacher-field teacher-wide">Custom personality<GrowingTextarea name="personality" value={customPersonality} onChange={event => {
                setPersonalityChoice('');
                setCustomPersonality(event.target.value);
              }} maxLength={2000} placeholder="Type here… describe the patient’s manner, worries, and how they communicate." /></label>
              <label className="teacher-field">Speaking style<select name="style" value={customStyle} onChange={event => {
                setPersonalityChoice('');
                setCustomStyle(event.target.value);
              }}>
                <option value="direct">Direct</option><option value="reserved">Reserved</option>
                <option value="anxious">Anxious</option><option value="talkative">Talkative</option>
              </select></label>
            </>}
        </fieldset>
        <fieldset disabled={saving} hidden={step !== 1} className="teacher-form teacher-step" aria-label="Condition">
          <div className="teacher-wide teacher-fields">
            {anatomyExamples && Object.keys(anatomyExamples).length > 0 && <label className="teacher-field">Case ideas by anatomy
              <select value={chosenExample ? anatomy : ''} onChange={event => setAnatomy(event.target.value)}>
                <option value="">Choose relevant anatomy (optional)</option>
                {Object.keys(anatomyExamples).map(option => <option key={option}>{option}</option>)}
              </select>
            </label>}
            {chosenExample && <button type="button" className="secondary" disabled={!!diagnosis.trim()} onClick={() => {
              setDiagnosis(chosenExample);
              setDiagnosisExample(anatomy);
            }}>
              Use example: {chosenExample}
            </button>}
            <label className="teacher-field">Relevant anatomy or reproductive history
              <GrowingTextarea name="clinical_context" maxLength={2000} placeholder="Type here… write what the patient would say if asked. Leave blank if irrelevant to the case." />
            </label>
          </div>
          <label className="teacher-field">Case title<input name="title" required maxLength={160} placeholder="Use a title that keeps the diagnosis private" /></label>
          <label className="teacher-field">Pain at rest (0–10)
            <select name="resting_pain" defaultValue="0" required>
              {PAIN_AT_REST.map((label, score) => <option key={score} value={score}>{label}</option>)}
            </select>
          </label>
          <label className="teacher-field teacher-wide">Expected diagnosis<GrowingTextarea name="diagnosis" required maxLength={2000} value={diagnosis} onChange={event => updateDiagnosis(event.target.value)} /></label>
          <div className="teacher-wide teacher-fields">
            <label className="teacher-field">Sourced condition
              <select value={symptomPattern?.id ?? ''} disabled={!patterns.length}
                onChange={event => updateDiagnosis(patterns.find(item => item.id === event.target.value)?.diagnosis ?? '')}>
                <option value="">Choose a condition to use its symptom areas</option>
                {patterns.map(item => <option value={item.id} key={item.id}>{item.diagnosis}</option>)}
              </select>
            </label>
            {symptomPattern && <fieldset key={symptomPattern.id} className="teacher-fields teacher-symptom-areas">
              <legend>Symptom areas</legend>
              <p><a href={symptomPattern.source_url} target="_blank" rel="noreferrer">{symptomPattern.source_name}</a></p>
              {Object.entries(symptomPattern.areas).map(([id, label]) => <label key={id}>
                <input type="checkbox" name="symptom_area_ids" value={id} defaultChecked /> {label}
              </label>)}
              {Object.keys(symptomPattern.areas).length > 1 && <label className="teacher-field">How to use selected areas
                <select name="symptom_area_mode">
                  <option value="all">All selected areas in the same patient</option>
                  <option value="one">One selected area per consultation</option>
                </select>
              </label>}
              <label><input name="expected-areas" type="checkbox" defaultChecked /> Check in debrief</label>
            </fieldset>}
          </div>
          <label className="teacher-field">Chief complaint<input name="complaint" required maxLength={2000} /></label>
        </fieldset>
        <fieldset disabled={saving} hidden={step !== 2} className="teacher-form teacher-step" aria-label="Interview responses">
          <label className="teacher-field teacher-wide">Opening line<input name="opening" defaultValue="Hello." required maxLength={2000} /></label>
          <div className="teacher-wide teacher-fields">
            <p>Write what the patient says when asked. Mark facts students should uncover for the debrief.</p>
            <div className="teacher-fields">
              <label className="teacher-field">Symptom start date<input type="date" name="symptom_onset" /></label>
              <label className="teacher-field">How well does the patient remember?
                <select name="onset_precision">
                  <option value="exact">Remembers the exact date</option>
                  <option value="approximate">Gives a rough estimate</option>
                  <option value="unsure">Unsure but gives their best guess</option>
                </select>
              </label>
              <label className="teacher-field">Time of day (optional, for exact recall)<input type="time" name="symptom_onset_time" /></label>
              <label><input name="expected-onset" type="checkbox" defaultChecked /> Check symptom onset in debrief</label>
            </div>
            {history.map(key => <div className="teacher-fields" key={key}>
              <label className="teacher-field teacher-topic">{topicLabel(key)}<GrowingTextarea name={'history-' + key} maxLength={2000} onChange={event => {
                if (event.target.value.trim()) setInterviewError(false);
              }} /></label>
              <label><input name={'expected-' + key} type="checkbox" defaultChecked /> Expected fact</label>
              <button type="button" className="secondary" onClick={() => setHistory(items => items.filter(item => item !== key))}>Remove {topicLabel(key)}</button>
            </div>)}
            {interviewError && <p className="teacher-interview-error" id="teacher-interview-error" ref={interviewErrorMessage} tabIndex={-1}>
              Add at least one interview topic and write what the patient says.
            </p>}
            <label className="teacher-field">Add interview topic<select value="" disabled={!options}
              aria-describedby={interviewError ? 'teacher-interview-error' : undefined}
              onChange={event => setHistory([...history, event.target.value])}>
              <option value="" disabled>Choose a topic</option>
              {options?.topics.filter(key => !['timing', 'location', 'radiation'].includes(key) && !history.includes(key)).map(key => <option key={key} value={key}>{topicLabel(key)}</option>)}
            </select></label>
          </div>
          <div className="teacher-wide teacher-fields">
            <h3>Hidden Cues &amp; Triggers</h3>
            <p>Add two to four cues to practice following up on what the patient or companion says.</p>
            {cueIds.map((id, i) => <fieldset key={id} className="teacher-cue teacher-fields">
              <legend>Cue {i + 1}</legend>
              <label className="teacher-field">Cue text or trigger<input name={id + '-trigger'} required maxLength={2000} /></label>
              <label className="teacher-field">Category<select name={id + '-type'}>
                <option value="clinical">Clinical Cue</option><option value="patient">Patient/Social Cue</option>
              </select></label>
              <label className="teacher-field">Where the cue is heard<select name={id + '-source'} defaultValue="chief_complaint">
                <option value="chief_complaint">When the patient describes the complaint</option>
                <option value="opening">In the opening line</option>
                {history.map(topic => <option key={topic} value={topic}>When asked about {topicLabel(topic)}</option>)}
                <option value="existing">Already in a patient or companion line</option>
              </select></label>
              <label className="teacher-field">Expected student follow-up<GrowingTextarea name={id + '-follow-up'} required maxLength={2000} /></label>
              <button type="button" className="secondary" onClick={() => { setCueIds(ids => ids.filter(key => key !== id)); setError(''); }}>Remove cue {i + 1}</button>
            </fieldset>)}
            <button type="button" className="secondary" disabled={cueIds.length >= 4}
              onClick={() => { setCueIds(ids => [...ids, crypto.randomUUID()]); setError(''); }}>Add cue</button>
          </div>
        </fieldset>
        <fieldset disabled={saving} hidden={step !== 3} className="teacher-form teacher-step" aria-label="Examination findings">
          <div className="teacher-wide teacher-fields">
            {exams.map(key => <div className="teacher-fields" key={key}>
              <label className="teacher-field">{options?.exams.find(exam => exam.id === key)?.label}<GrowingTextarea name={'exam-' + key} maxLength={2000} required /></label>
              <button type="button" className="secondary" onClick={() => setExams(items => items.filter(item => item !== key))}>Remove finding</button>
            </div>)}
            <label className="teacher-field">Add examination<select value="" disabled={!options} onChange={event => setExams([...exams, event.target.value])}>
              <option value="" disabled>Choose an exam</option>
              {options?.exams.filter(exam => !exams.includes(exam.id)).map(exam => <option key={exam.id} value={exam.id}>{exam.region} · {exam.label}</option>)}
            </select></label>
          </div>
          <details className="teacher-wide"><summary>Vital signs</summary>
            <div className="teacher-form">
              {[['pulse', 'Pulse', 'bpm'], ['blood_pressure', 'Blood pressure', 'mmHg'], ['oxygen', 'Oxygen saturation', '%'], ['temperature', 'Temperature', '°C']].map(([id, label, unit]) =>
                <label className="teacher-field" key={id}>{label}<input name={'vital-' + id} maxLength={160} placeholder={unit} /></label>)}
            </div>
          </details>
        </fieldset>
        <fieldset disabled={saving} hidden={!lastStep} className="teacher-form teacher-step" aria-label="Companion">
          <label className="teacher-wide"><input type="checkbox" checked={hasCompanion}
            onChange={event => setHasCompanion(event.target.checked)} /> Add a companion to the consultation</label>
          {hasCompanion && <>
            <label className="teacher-field">Companion name
              <input name="companion_name" required maxLength={160} />
            </label>
            <label className="teacher-field">Relationship to patient
              <input name="companion_relation" required maxLength={160} placeholder="Wife, friend, or carer" />
            </label>
            <label className="teacher-field">Companion personality
              <select value={companionPersonality} onChange={event => setCompanionPersonality(event.target.value)}
                aria-describedby="companion-personality-description">
                {guestPersonalities.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
            </label>
            <p className="teacher-wide" id="companion-personality-description">
              {guestPersonalities.find(preset => preset.id === companionPersonality)?.description}
            </p>
            <label className="teacher-field">Fact the companion can share
              <select value={companionFact} onChange={event => setCompanionTopic(event.target.value)}>
                <option value="">No case fact</option>
                {['chief_complaint', ...history].map(key => <option key={key} value={key}>{topicLabel(key)}</option>)}
              </select>
            </label>
            {companionFact && <label className="teacher-field teacher-wide">What the companion will say
              <GrowingTextarea name="companion_observation" required maxLength={2000}
                placeholder="Describe the selected fact in the companion?s own words." />
            </label>}
          </>}
        </fieldset>
        </div>
        <div className="teacher-step-actions">
          {step > 0 && <button className="secondary" type="button" disabled={saving || nextStep !== null}
            onClick={() => goToStep(step - 1)}>Back</button>}
          <button className="teacher-primary" type="submit" disabled={nextStep !== null || saving || (lastStep && !options)}>
            {lastStep ? (saving ? 'Publishing…' : 'Publish patient case') : 'Next'}
          </button>
          {lastStep && hasCompanion && <button type="submit" className="secondary" value="skip-companion" disabled={saving || !options}>
            Skip companion and publish
          </button>}
        </div>
      </form>
    </section>
    </div>
    <section className="teacher-panel" aria-labelledby="published-cases">
      <h2 id="published-cases">Teacher-created cases</h2>
      {options && !catalog.length && <p>Published cases appear in the student patient picker.</p>}
      {!!catalog.length && <ul className="teacher-list">{catalog.map(item => <li className="teacher-row" key={item.id}>
        <span><strong>{item.patient_name}</strong><br />{item.title}</span>
        <span><a href={caseLink(item.id, true)} target="_blank" rel="noreferrer">Preview</a> · <a href={caseLink(item.id)}>Student link</a></span>
      </li>)}</ul>}
    </section>
  </div>;
}
