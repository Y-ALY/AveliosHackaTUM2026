import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { caseRequest, CaseRequestError, type CaseSummary } from '../encounter/api';
import type { HiddenCue } from '../encounter/evaluation';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import { personas } from '../personas';
import GrowingTextarea from './GrowingTextarea';
import TrustPreview, { archetypeFor, type Archetype } from './TrustPreview';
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

const STEP_PATHS = ['', 'condition', 'interview', 'examination', 'companion'];
const DRAFT_KEY = 'avelios.teacher.case-draft.v1';
const emptyDraft = {
  reached: 0, model: personas[0].id as string, patientName: '', nationality: '', gender: '', anatomy: '',
  diagnosis: '', diagnosisExample: '', personalityChoice: null as string | null, customPersonality: '', customStyle: 'direct',
  // Trust-only personality modifiers: the archetype for a custom personality, and a tweaked starting trust.
  customArchetype: 'cooperative' as Archetype, startingTrust: null as number | null,
  hasCompanion: false, companionPersonality: 'supportive', companionTopic: '',
  history: [] as string[], cueIds: [] as string[], exams: [] as string[],
  values: {} as Record<string, string>, checks: {} as Record<string, boolean>,
};

export default function CaseBuilder({ stepPath, openPage }: { stepPath: string; openPage(path: string, replace?: boolean): void }) {
  const [options, setOptions] = useState<BuilderOptions>();
  const [connectionError, setConnectionError] = useState('');
  const [catalog, setCatalog] = useState<CaseSummary[]>([]);
  const [draft, setDraft] = useState<typeof emptyDraft>(() => {
    try {
      const saved = sessionStorage.getItem(DRAFT_KEY);
      return saved ? { ...emptyDraft, ...JSON.parse(saved) } : emptyDraft;
    } catch { return emptyDraft; }
  });
  const { model, patientName, nationality, gender, anatomy, diagnosis, diagnosisExample, personalityChoice, customPersonality,
    customStyle, customArchetype, startingTrust, hasCompanion, companionPersonality, companionTopic, history, cueIds, exams } = draft;
  const edit = (patch: Partial<typeof draft>) => setDraft(current => ({ ...current, ...patch }));
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    try {
      if (draft === emptyDraft) sessionStorage.removeItem(DRAFT_KEY);
      else sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [draft]);

  function field(name: string, fallback = '') {
    return {
      name, value: draft.values[name] ?? fallback,
      onChange(event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) {
        edit({ values: { ...draft.values, [name]: event.currentTarget.value } });
      },
    };
  }

  function checkbox(name: string, value = 'on') {
    const key = name + '/' + value;
    return {
      name, value, checked: draft.checks[key] ?? true,
      onChange(event: ChangeEvent<HTMLInputElement>) {
        edit({ checks: { ...draft.checks, [key]: event.currentTarget.checked } });
      },
    };
  }
  /** Randomise persona (AGENTS.md): a fresh card the teacher can preview, edit, reroll and save. It varies how much the
   * patient says, how nervous they sound and how readily they volunteer what they may share. */
  function randomisePersona() {
    const pick = <T,>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)];
    const styles = ['direct', 'reserved', 'anxious', 'talkative'].filter(item => item !== customStyle);
    const tone = ['Relaxed and matter-of-fact.', 'A little nervous but willing to talk.', 'Warm and quietly humorous.',
      'Tense and keen to get it over with.', 'Calm, polite and a bit formal.'];
    const detail = ['Waits to be asked about details.', 'Volunteers a brief relevant detail when it helps.',
      'Gives short answers until the student shows interest.', 'Talks around the question before getting to the point.'];
    edit({ personalityChoice: '', customStyle: pick(styles), customPersonality: `${pick(tone)} ${pick(detail)}` });
  }
  const [view, setView] = useState<'face' | 'body'>('body');
  const [interviewError, setInterviewError] = useState(false);
  const [error, setError] = useState('');
  const [published, setPublished] = useState<CaseSummary>();
  const [saving, setSaving] = useState(false);
  const step = STEP_PATHS.indexOf(stepPath);
  const [nextStep, setNextStep] = useState<number | null>(null);
  const stepViewport = useRef<HTMLDivElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const interviewErrorMessage = useRef<HTMLParagraphElement>(null);
  const previousStep = useRef(step);
  const lastStep = step === BUILDER_STEPS.length - 1;

  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    setNextStep(null);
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
  const archetype = selectedPersonality ? archetypeFor(selectedPersonality.id) : customArchetype;
  const guestPersonalities = options?.companion_personalities ?? [];
  const companionFact = companionTopic === 'chief_complaint' || history.includes(companionTopic) ? companionTopic : '';
  const patterns = options?.symptom_patterns ?? [];
  const symptomPattern = patterns.find(item => item.diagnosis.toLowerCase() === diagnosis.trim().toLowerCase());
  const patientDetails = [gender.trim(), nationality.trim()].filter(Boolean).join(' · ');

  useEffect(() => {
    if (!options) return;
    if (anatomy && !chosenExample) edit({ anatomy: '' });
    if (diagnosisExample && !anatomyExamples?.[diagnosisExample]) {
      edit({ diagnosisExample: '', diagnosis: '' });
    }
  }, [options, anatomy, chosenExample, anatomyExamples, diagnosisExample]);

  function updateDiagnosis(value: string) {
    edit({ diagnosisExample: '', diagnosis: value });
  }

  function showStep(target: number, replace = false) {
    openPage('/teacher/cases' + (target ? '/' + STEP_PATHS[target] : ''), replace);
  }

  function goToStep(target: number) {
    if (target > draft.reached) edit({ reached: target });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) showStep(target);
    else setNextStep(target);
  }

  async function advanceOrPublish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (nextStep !== null || saving) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const includeCompanion = hasCompanion && submitter?.value !== 'skip-companion';
    // Browser Forward can revisit a completed step after an earlier answer was cleared.
    const fieldsets = form.querySelectorAll('fieldset.teacher-step');
    for (const [index, fieldset] of Array.from(fieldsets).entries()) {
      if (lastStep ? index === step && !includeCompanion : index !== step) continue;
      const invalid = fieldset.querySelector<HTMLInputElement>('input:invalid, select:invalid, textarea:invalid');
      if (!invalid) continue;
      if (index === step) invalid.reportValidity();
      else {
        setError(`Complete the required fields in ${BUILDER_STEPS[index]} before publishing.`);
        showStep(index);
      }
      return;
    }
    setError('');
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
    if (step === INTERVIEW_STEP || lastStep) {
      if (cueIds.length === 1) {
        setError('Add a second hidden cue or remove the first to publish without cues.');
        if (lastStep) showStep(INTERVIEW_STEP);
        return;
      }
      if (!Object.keys(responses).length) {
        setInterviewError(true);
        if (lastStep) showStep(INTERVIEW_STEP);
        interviewErrorMessage.current?.focus();
        return;
      }
      setInterviewError(false);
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
        personality_archetype: archetype,
        ...(startingTrust !== null && { starting_trust: startingTrust }),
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
      setDraft(emptyDraft);
      setInterviewError(false);
      showStep(0, true);
    } catch (e) {
      setError(e instanceof Error ? teachingError(e) : 'Unable to publish the case.');
    } finally {
      setSaving(false);
    }
  }

  if (step < 0 || step > draft.reached) return <section className="teacher-panel">
    <h2>Case draft unavailable at this step</h2>
    <p>{draft.reached ? 'Complete the earlier steps in this draft before opening this step.'
      : 'This link needs a case draft from this browser tab. Start with the patient profile.'}</p>
    <button type="button" className="secondary" onClick={() => showStep(draft.reached, true)}>
      Return to {BUILDER_STEPS[draft.reached]}
    </button>
  </section>;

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
      {storageError && <p role="status">This browser cannot keep the draft when you leave the case builder.</p>}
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
            showStep(nextStep);
            setNextStep(null);
          }}>
        <fieldset disabled={saving} hidden={step !== 0} className="teacher-form teacher-step teacher-profile" aria-label="Patient profile">
          <label className="teacher-field">Patient name<input name="patient_name" value={patientName} onChange={event => edit({ patientName: event.target.value })} required maxLength={160} /></label>
          <label className="teacher-field">Nationality<input name="nationality" value={nationality} onChange={event => edit({ nationality: event.target.value })} maxLength={160} placeholder="Optional" /></label>
          <label className="teacher-field">Gender identity
            <select name="gender" value={gender} onChange={event => edit({ gender: event.target.value })}>
              <option value="">Not specified</option>
              <option>Woman</option>
              <option>Man</option>
              <option>Nonbinary</option>
              <option>Another gender identity</option>
            </select>
          </label>
          <label className="teacher-field">Age<input {...field('age', '35')} type="number" min={18} max={120} required /></label>
          <label className="teacher-field">3D body model<select name="template_id" value={model} onChange={event => edit({ model: event.target.value })}>
            {personas.filter(template => !template.clinicalCaseId).map(template => <option value={template.id} key={template.id}>{template.name} model</option>)}
          </select></label>
          <div className="teacher-field">
            <label htmlFor="teacher-personality">Personality</label>
            <select id="teacher-personality" value={selectedPersonality?.id ?? ''}
              aria-describedby={selectedPersonality ? 'teacher-personality-description' : undefined}
              onChange={event => edit({ personalityChoice: event.target.value, startingTrust: null })}>
              {personalityPresets.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              <option value="">Other (write your own)</option>
            </select>
            <button type="button" className="secondary teacher-randomise" onClick={randomisePersona}>Randomise persona</button>
          </div>
          {selectedPersonality
            ? <p className="teacher-wide teacher-personality-description" id="teacher-personality-description">{selectedPersonality.personality}</p>
            : <>
              <label className="teacher-field teacher-wide">Custom personality<GrowingTextarea name="personality" value={customPersonality} onChange={event => {
                edit({ personalityChoice: '', customPersonality: event.target.value });
              }} maxLength={2000} placeholder="Type here… describe the patient’s manner, worries, and how they communicate." /></label>
              <label className="teacher-field">Speaking style<select name="style" value={customStyle} onChange={event => {
                edit({ personalityChoice: '', customStyle: event.target.value });
              }}>
                <option value="direct">Direct</option><option value="reserved">Reserved</option>
                <option value="anxious">Anxious</option><option value="talkative">Talkative</option>
              </select></label>
              <label className="teacher-field">Trust personality<select name="personality_archetype" value={customArchetype} onChange={event => {
                edit({ customArchetype: event.target.value as Archetype, startingTrust: null });
              }}>
                <option value="cooperative">Cooperative</option><option value="impatient">Impatient</option>
                <option value="anxious">Anxious</option><option value="stoic">Stoic</option>
              </select></label>
            </>}
          <TrustPreview archetype={archetype} startingTrust={startingTrust} onStartingTrust={value => edit({ startingTrust: value })} />
        </fieldset>
        <fieldset disabled={saving} hidden={step !== 1} className="teacher-form teacher-step" aria-label="Condition">
          <div className="teacher-wide teacher-fields">
            {anatomyExamples && Object.keys(anatomyExamples).length > 0 && <label className="teacher-field">Case ideas by anatomy
              <select value={chosenExample ? anatomy : ''} onChange={event => edit({ anatomy: event.target.value })}>
                <option value="">Choose relevant anatomy (optional)</option>
                {Object.keys(anatomyExamples).map(option => <option key={option}>{option}</option>)}
              </select>
            </label>}
            {chosenExample && <button type="button" className="secondary" disabled={!!diagnosis.trim()} onClick={() => {
              edit({ diagnosis: chosenExample, diagnosisExample: anatomy });
            }}>
              Use example: {chosenExample}
            </button>}
            <label className="teacher-field">Relevant anatomy or reproductive history
              <GrowingTextarea {...field('clinical_context')} maxLength={2000} placeholder="Type here… write what the patient would say if asked. Leave blank if irrelevant to the case." />
            </label>
          </div>
          <label className="teacher-field">Case title<input {...field('title')} required maxLength={160} placeholder="Use a title that keeps the diagnosis private" /></label>
          <label className="teacher-field">Pain at rest (0–10)
            <select {...field('resting_pain', '0')} required>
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
                <input type="checkbox" {...checkbox('symptom_area_ids', id)} /> {label}
              </label>)}
              {Object.keys(symptomPattern.areas).length > 1 && <label className="teacher-field">How to use selected areas
                <select {...field('symptom_area_mode', 'all')}>
                  <option value="all">All selected areas in the same patient</option>
                  <option value="one">One selected area per consultation</option>
                </select>
              </label>}
              <label><input {...checkbox('expected-areas')} type="checkbox" /> Check in debrief</label>
            </fieldset>}
          </div>
          <label className="teacher-field">Chief complaint<input {...field('complaint')} required maxLength={2000} /></label>
        </fieldset>
        <fieldset disabled={saving} hidden={step !== 2} className="teacher-form teacher-step" aria-label="Interview responses">
          <label className="teacher-field teacher-wide">Opening line<input {...field('opening', 'Hello.')} required maxLength={2000} /></label>
          <div className="teacher-wide teacher-fields">
            <p>Write what the patient says when asked. Mark facts students should uncover for the debrief.</p>
            <div className="teacher-fields">
              <label className="teacher-field">Symptom start date<input type="date" {...field('symptom_onset')} /></label>
              <label className="teacher-field">How well does the patient remember?
                <select {...field('onset_precision', 'exact')}>
                  <option value="exact">Remembers the exact date</option>
                  <option value="approximate">Gives a rough estimate</option>
                  <option value="unsure">Unsure but gives their best guess</option>
                </select>
              </label>
              <label className="teacher-field">Time of day (optional, for exact recall)<input type="time" {...field('symptom_onset_time')} /></label>
              <label><input {...checkbox('expected-onset')} type="checkbox" /> Check symptom onset in debrief</label>
            </div>
            {history.map(key => <div className="teacher-fields" key={key}>
              <label className="teacher-field teacher-topic">{topicLabel(key)}<GrowingTextarea {...field('history-' + key)} maxLength={2000} onInput={event => {
                if (event.currentTarget.value.trim()) setInterviewError(false);
              }} /></label>
              <label><input {...checkbox('expected-' + key)} type="checkbox" /> Expected fact</label>
              <button type="button" className="secondary" onClick={() => edit({ history: history.filter(item => item !== key) })}>Remove {topicLabel(key)}</button>
            </div>)}
            {interviewError && <p className="teacher-interview-error" id="teacher-interview-error" ref={interviewErrorMessage} tabIndex={-1}>
              Add at least one interview topic and write what the patient says.
            </p>}
            <label className="teacher-field">Add interview topic<select value="" disabled={!options}
              aria-describedby={interviewError ? 'teacher-interview-error' : undefined}
              onChange={event => edit({ history: [...history, event.target.value] })}>
              <option value="" disabled>Choose a topic</option>
              {options?.topics.filter(key => !['timing', 'location', 'radiation'].includes(key) && !history.includes(key)).map(key => <option key={key} value={key}>{topicLabel(key)}</option>)}
            </select></label>
          </div>
          <div className="teacher-wide teacher-fields">
            <h3>Hidden Cues &amp; Triggers</h3>
            <p>Add two to four cues to practice following up on what the patient or companion says.</p>
            {cueIds.map((id, i) => <fieldset key={id} className="teacher-cue teacher-fields">
              <legend>Cue {i + 1}</legend>
              <label className="teacher-field">Cue text or trigger<input {...field(id + '-trigger')} required maxLength={2000} /></label>
              <label className="teacher-field">Category<select {...field(id + '-type', 'clinical')}>
                <option value="clinical">Clinical Cue</option><option value="patient">Patient/Social Cue</option>
              </select></label>
              <label className="teacher-field">Where the cue is heard<select {...field(id + '-source', 'chief_complaint')}>
                <option value="chief_complaint">When the patient describes the complaint</option>
                <option value="opening">In the opening line</option>
                {history.map(topic => <option key={topic} value={topic}>When asked about {topicLabel(topic)}</option>)}
                <option value="existing">Already in a patient or companion line</option>
              </select></label>
              <label className="teacher-field">Expected student follow-up<GrowingTextarea {...field(id + '-follow-up')} required maxLength={2000} /></label>
              <button type="button" className="secondary" onClick={() => { edit({ cueIds: cueIds.filter(key => key !== id) }); setError(''); }}>Remove cue {i + 1}</button>
            </fieldset>)}
            <button type="button" className="secondary" disabled={cueIds.length >= 4}
              onClick={() => { edit({ cueIds: [...cueIds, crypto.randomUUID()] }); setError(''); }}>Add cue</button>
          </div>
        </fieldset>
        <fieldset disabled={saving} hidden={step !== 3} className="teacher-form teacher-step" aria-label="Examination findings">
          <div className="teacher-wide teacher-fields">
            {exams.map(key => <div className="teacher-fields" key={key}>
              <label className="teacher-field">{options?.exams.find(exam => exam.id === key)?.label}<GrowingTextarea {...field('exam-' + key)} maxLength={2000} required /></label>
              <button type="button" className="secondary" onClick={() => edit({ exams: exams.filter(item => item !== key) })}>Remove finding</button>
            </div>)}
            <label className="teacher-field">Add examination<select value="" disabled={!options} onChange={event => edit({ exams: [...exams, event.target.value] })}>
              <option value="" disabled>Choose an exam</option>
              {options?.exams.filter(exam => !exams.includes(exam.id)).map(exam => <option key={exam.id} value={exam.id}>{exam.region} · {exam.label}</option>)}
            </select></label>
          </div>
          <details className="teacher-wide"><summary>Vital signs</summary>
            <div className="teacher-form">
              {[['pulse', 'Pulse', 'bpm'], ['blood_pressure', 'Blood pressure', 'mmHg'], ['oxygen', 'Oxygen saturation', '%'], ['temperature', 'Temperature', '°C']].map(([id, label, unit]) =>
                <label className="teacher-field" key={id}>{label}<input {...field('vital-' + id)} maxLength={160} placeholder={unit} /></label>)}
            </div>
          </details>
        </fieldset>
        <fieldset disabled={saving} hidden={!lastStep} className="teacher-form teacher-step" aria-label="Companion">
          <label className="teacher-wide"><input type="checkbox" checked={hasCompanion}
            onChange={event => edit({ hasCompanion: event.target.checked })} /> Add a companion to the consultation</label>
          {hasCompanion && <>
            <label className="teacher-field">Companion name
              <input {...field('companion_name')} required maxLength={160} />
            </label>
            <label className="teacher-field">Relationship to patient
              <input {...field('companion_relation')} required maxLength={160} placeholder="Wife, friend, or carer" />
            </label>
            <label className="teacher-field">Companion personality
              <select value={companionPersonality} onChange={event => edit({ companionPersonality: event.target.value })}
                aria-describedby="companion-personality-description">
                {guestPersonalities.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
            </label>
            <p className="teacher-wide" id="companion-personality-description">
              {guestPersonalities.find(preset => preset.id === companionPersonality)?.description}
            </p>
            <label className="teacher-field">Fact the companion can share
              <select value={companionFact} onChange={event => edit({ companionTopic: event.target.value })}>
                <option value="">No case fact</option>
                {['chief_complaint', ...history].map(key => <option key={key} value={key}>{topicLabel(key)}</option>)}
              </select>
            </label>
            {companionFact && <label className="teacher-field teacher-wide">What the companion will say
              <GrowingTextarea {...field('companion_observation')} required maxLength={2000}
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
      {options && !catalog.length && <p>Published cases are available in the student waiting room.</p>}
      {!!catalog.length && <ul className="teacher-list">{catalog.map(item => <li className="teacher-row" key={item.id}>
        <span><strong>{item.patient_name}</strong><br />{item.title}</span>
        <span><a href={caseLink(item.id, true)} target="_blank" rel="noreferrer">Preview</a> · <a href={caseLink(item.id)}>Student link</a></span>
      </li>)}</ul>}
    </section>
  </div>;
}
