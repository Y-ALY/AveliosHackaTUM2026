import { useEffect, useState, type FormEvent } from 'react';
import { caseRequest, CaseRequestError, type CaseSummary, type Session } from '../encounter/api';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import { personas } from '../personas';
import AttemptReview from './AttemptReview';
import './teaching.css';

interface BuilderOptions {
  topics: string[];
  exams: { id: string; label: string; region: string }[];
  symptom_patterns: { id: string; diagnosis: string; source_name: string; source_url: string; areas: Record<string, string> }[];
}

interface Submission {
  student: string;
  submitted_at: string;
  session: Session;
  diagnosis: string;
  expected_diagnosis: string;
  notes: string;
  plan: string;
}

const topicLabel = (key: string) => key.replaceAll('_', ' ');
const dateLabel = (date: string) => new Date(date).toLocaleString();
const ANATOMY_EXAMPLES = {
  Uterus: 'Uterine fibroids',
  Ovaries: 'Ovarian cyst',
  Prostate: 'Benign prostate enlargement',
} as const;
const teachingError = (error: Error) => error instanceof CaseRequestError && error.status === 404
  ? 'Teacher mode needs the current case service. Restart the dev servers with npm run dev, then retry.'
  : error.message;
const caseLink = (id: string, preview = false) =>
  `?engine=local&patient=${encodeURIComponent(id)}${preview ? '&teacherPreview=1' : ''}`;

export default function TeacherDashboard({ onExit }: { onExit(): void }) {
  const [page, setPage] = useState<'progress' | 'cases'>('progress');

  return <main className="teacher">
    <header className="teacher-bar">
      <div className="entry-brand"><span aria-hidden="true">V</span>Virtual Interview Patient</div>
      <button type="button" className="secondary" onClick={onExit}>Student mode</button>
    </header>
    <div className="teacher-content">
      <h1>Teacher dashboard</h1>
      <p className="t-label">Demo workspace · Use fictional student and patient names.</p>
      <nav className="teacher-tabs" aria-label="Teacher dashboard">
        <button type="button" aria-pressed={page === 'progress'} onClick={() => setPage('progress')}>Student progress</button>
        <button type="button" aria-pressed={page === 'cases'} onClick={() => setPage('cases')}>Patient case builder</button>
      </nav>
      {page === 'progress' ? <Progress /> : <CaseBuilder />}
    </div>
  </main>;
}

function Progress() {
  const [submissions, setSubmissions] = useState<Submission[]>();
  const [error, setError] = useState('');
  const [student, setStudent] = useState('');
  const [attempt, setAttempt] = useState('');
  const [reviewing, setReviewing] = useState('');
  const [reviewed, setReviewed] = useState<Record<string, string>>({});
  const refresh = () => {
    setError('');
    void caseRequest<Submission[]>('/api/v1/teaching/submissions').then(setSubmissions, e => setError(teachingError(e)));
    void caseRequest<Record<string, string>>('/api/v1/teaching/feedback').then(setReviewed, () => setReviewed({}));
  };
  useEffect(refresh, []);
  const students = new Map<string, string>();
  for (const item of submissions ?? []) students.set(item.student.toLowerCase(), item.student);
  const visible = submissions?.filter(item => !student || item.student.toLowerCase() === student) ?? [];
  const selected = visible.find(item => item.session.session_id === attempt) ?? visible[0];
  const open = submissions?.find(item => item.session.session_id === reviewing);
  if (open) return <AttemptReview key={reviewing} item={open} onBack={() => setReviewing('')}
    onSaved={updated => setReviewed(items => ({ ...items, [reviewing]: updated }))} />;

  return <section className="teacher-panel" aria-labelledby="teacher-progress">
    <div className="teacher-row">
      <h2 id="teacher-progress">Submitted consultations</h2>
      <button type="button" className="secondary" onClick={refresh}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!submissions && !error && <p role="status">Loading consultations…</p>}
    {submissions?.length === 0 && <p>When a student submits from Debrief, their consultation appears here.</p>}
    {!!submissions?.length && <>
      <label className="teacher-field">Student
        <select value={student} onChange={event => { setStudent(event.target.value); setAttempt(''); }}>
          <option value="">All students</option>
          {[...students].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <p>{visible.length} {visible.length === 1 ? 'consultation' : 'consultations'} · {new Set(visible.map(item => item.session.case.id)).size} cases</p>
      <div className="teacher-progress">
        <ul className="teacher-list">{visible.map(item => <li key={item.session.session_id}>
          <button type="button" aria-pressed={selected?.session.session_id === item.session.session_id} onClick={() => setAttempt(item.session.session_id)}>
            <strong>{item.student}</strong><span>{item.session.case.patient_name}</span>
            <small>{dateLabel(item.submitted_at)}</small>
            {reviewed[item.session.session_id] && <small className="review-badge">Reviewed</small>}
          </button>
        </li>)}</ul>
        {selected && <Attempt key={selected.session.session_id} item={selected} onOpen={() => setReviewing(selected.session.session_id)} />}
      </div>
    </>}
  </section>;
}

function Attempt({ item, onOpen }: { item: Submission; onOpen(): void }) {
  const dialogue = item.session.history.filter(turn => turn.kind === 'dialogue');
  const exams = item.session.history.filter(turn => turn.kind === 'exam');
  return <article className="teacher-attempt">
    <div className="teacher-row">
      <h3>{item.session.case.title}</h3>
      <button type="button" className="teacher-primary" onClick={onOpen}>Open review</button>
    </div>
    <p>{dialogue.length} interview turns · {exams.length} exams</p>
    <dl>
      <dt>Student diagnosis</dt><dd>{item.diagnosis || 'No diagnosis entered'}</dd>
      <dt>Case diagnosis</dt><dd>{item.expected_diagnosis}</dd>
    </dl>
    <details><summary>Interview transcript</summary>
      {dialogue.length ? dialogue.map(turn => <p key={turn.sequence}><strong>Student:</strong> {turn.student_text}<br /><strong>Patient:</strong> {turn.reply.text}</p>) : <p>No interview turns recorded.</p>}
    </details>
    <details><summary>Examination findings</summary>
      {exams.length ? exams.map(turn => <p key={turn.sequence}><strong>{turn.region} · {turn.action}</strong><br />{turn.finding || turn.reply.text}</p>) : <p>No examinations recorded.</p>}
    </details>
    <details><summary>Notes and plan</summary>
      <p className="teacher-verbatim">{item.notes || 'No notes entered.'}</p>
      <p className="teacher-verbatim">{item.plan || 'No plan entered.'}</p>
    </details>
  </article>;
}

function CaseBuilder() {
  const [options, setOptions] = useState<BuilderOptions>();
  const [connectionError, setConnectionError] = useState('');
  const [catalog, setCatalog] = useState<CaseSummary[]>([]);
  const [model, setModel] = useState<string>(personas[0].id);
  const [patientName, setPatientName] = useState('');
  const [nationality, setNationality] = useState('');
  const [gender, setGender] = useState('');
  const [anatomy, setAnatomy] = useState<keyof typeof ANATOMY_EXAMPLES | ''>('');
  const [diagnosis, setDiagnosis] = useState('');
  const [personality, setPersonality] = useState('');
  const [style, setStyle] = useState('direct');
  const [view, setView] = useState<'face' | 'body'>('body');
  const [history, setHistory] = useState<string[]>([]);
  const [exams, setExams] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [published, setPublished] = useState<CaseSummary>();
  const [saving, setSaving] = useState(false);
  function loadBuilder() {
    setConnectionError('');
    void Promise.all([
      caseRequest<BuilderOptions>('/api/v1/teaching/builder'),
      caseRequest<CaseSummary[]>('/api/v1/cases'),
    ]).then(([builder, cases]) => {
      if (!Array.isArray(builder.symptom_patterns)) {
        setOptions(undefined);
        setConnectionError('Symptom authoring needs the current case service. Restart the dev servers with npm run dev, then retry.');
        return;
      }
      setOptions(builder);
      setCatalog(cases.filter(item => item.id.startsWith('custom-')));
    }, e => setConnectionError(teachingError(e)));
  }
  useEffect(loadBuilder, []);
  const asset = getPatientAsset(model);
  const patterns = options?.symptom_patterns ?? [];
  const symptomPattern = patterns.find(item => item.diagnosis.toLowerCase() === diagnosis.trim().toLowerCase());

  function randomisePersona() {
    const length = ['direct', 'reserved', 'talkative'].filter(item => item !== style);
    const next = length[Math.floor(Math.random() * length.length)];
    const tone = ['Relaxed and matter-of-fact.', 'A little nervous but willing to talk.', 'Warm and quietly humorous.'];
    const detail = ['Waits to be asked about details.', 'Volunteers a brief relevant detail when it helps.'];
    setStyle(next);
    setPersonality(`${tone[Math.floor(Math.random() * tone.length)]} ${detail[Math.floor(Math.random() * detail.length)]}`);
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const optionalFields = (keys: string[], prefix: string) => Object.fromEntries(keys.flatMap(key => {
      const value = String(data.get(prefix + key) ?? '').trim();
      return value ? [[key, value]] : [];
    }));
    const responses = optionalFields(history, 'history-');
    const symptomOnset = String(data.get('symptom_onset') ?? '');
    const symptomAreas = data.getAll('symptom_area_ids');
    setError('');
    setSaving(true);
    try {
      const result = await caseRequest<CaseSummary>('/api/v1/teaching/cases', {
        ...Object.fromEntries(['patient_name', 'title', 'template_id', 'opening', 'complaint', 'style'].map(key => [key, String(data.get(key)).trim()])),
        diagnosis: diagnosis.trim(),
        nationality: nationality.trim() || null,
        gender: gender.trim() || null,
        clinical_context: String(data.get('clinical_context')).trim() || null,
        symptom_onset: symptomOnset || null,
        symptom_onset_time: data.get('symptom_onset_time') || null,
        onset_precision: data.get('onset_precision'),
        symptom_pattern: symptomPattern?.id ?? null,
        symptom_area_ids: symptomAreas,
        symptom_area_mode: data.get('symptom_area_mode') ?? 'all',
        personality: personality.trim() || null,
        reassurance_reply: String(data.get('reassurance_reply')).trim() || null,
        age: Number(data.get('age')),
        resting_pain: Number(data.get('resting_pain')),
        history: responses,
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
      setPersonality('');
      setStyle('direct');
      setHistory([]);
      setExams([]);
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
        {gender.trim() && <span>{gender.trim()}</span>}
        {nationality.trim() && <span>{nationality.trim()}</span>}
        <span>Speaking style · {style}</span>
        {personality.trim() && <p className="teacher-verbatim">{personality.trim()}</p>}
      </div>
    </section>
    <section className="teacher-panel" aria-labelledby="new-case">
      <h2 id="new-case">Create a patient case</h2>
      {connectionError && <div className="teacher-builder-notice">
        <p role="alert">{connectionError} You can keep working on the draft here.</p>
        <button className="secondary" type="button" onClick={loadBuilder}>Retry connection</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      <form onSubmit={publish}>
        <fieldset disabled={saving} className="teacher-form">
          <h3 className="teacher-wide">Patient profile</h3>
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
          <label className="teacher-field">Speaking style<select name="style" value={style} onChange={event => setStyle(event.target.value)}>
            <option value="direct">Direct</option><option value="reserved">Reserved</option>
            <option value="anxious">Anxious</option><option value="talkative">Talkative</option>
          </select></label>
          <button className="secondary" type="button" onClick={randomisePersona}>Randomise persona</button>
          <label className="teacher-field teacher-wide">Custom personality<textarea name="personality" value={personality} onChange={event => setPersonality(event.target.value)} maxLength={2000} rows={2} placeholder="Describe the patient’s manner and how they communicate." /></label>
          <label className="teacher-field teacher-wide">Response to reassurance<input name="reassurance_reply" maxLength={2000} placeholder="Optional. Write what the patient says when the student reassures them." /></label>
          <h3 className="teacher-wide">Condition</h3>
          <div className="teacher-wide teacher-fields">
            <label className="teacher-field">Case ideas by anatomy
              <select value={anatomy} onChange={event => setAnatomy(event.target.value as typeof anatomy)}>
                <option value="">Choose relevant anatomy (optional)</option>
                {Object.keys(ANATOMY_EXAMPLES).map(option => <option key={option}>{option}</option>)}
              </select>
            </label>
            {anatomy && <button type="button" className="secondary" disabled={!!diagnosis.trim()} onClick={() => setDiagnosis(ANATOMY_EXAMPLES[anatomy])}>
              Use example: {ANATOMY_EXAMPLES[anatomy]}
            </button>}
            <label className="teacher-field">Relevant anatomy or reproductive history
              <textarea name="clinical_context" rows={2} maxLength={2000} placeholder="Write what the patient would say if asked. Leave blank if irrelevant to the case." />
            </label>
          </div>
          <label className="teacher-field">Case title<input name="title" required maxLength={160} placeholder="Use a title that keeps the diagnosis private" /></label>
          <label className="teacher-field">Pain at rest (0–10)<input name="resting_pain" type="number" min={0} max={10} defaultValue={0} required /></label>
          <label className="teacher-field teacher-wide">Expected diagnosis<textarea name="diagnosis" required maxLength={2000} value={diagnosis} onChange={event => setDiagnosis(event.target.value)} /></label>
          <div className="teacher-wide teacher-fields">
            <label className="teacher-field">Sourced condition
              <select value={symptomPattern?.id ?? ''} disabled={!patterns.length}
                onChange={event => setDiagnosis(patterns.find(item => item.id === event.target.value)?.diagnosis ?? '')}>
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
          <label className="teacher-field">Opening line<input name="opening" defaultValue="Hello." required maxLength={2000} /></label>
          <label className="teacher-field">Chief complaint<input name="complaint" required maxLength={2000} /></label>
          <div className="teacher-wide teacher-fields">
            <h3>Interview responses</h3>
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
              <label className="teacher-field teacher-topic">{topicLabel(key)}<textarea name={'history-' + key} maxLength={2000} rows={2} /></label>
              <label><input name={'expected-' + key} type="checkbox" defaultChecked /> Expected fact</label>
              <button type="button" className="secondary" onClick={() => setHistory(items => items.filter(item => item !== key))}>Remove {topicLabel(key)}</button>
            </div>)}
            <label className="teacher-field">Add interview topic<select value="" disabled={!options} onChange={event => setHistory([...history, event.target.value])}>
              <option value="" disabled>Choose a topic</option>
              {options?.topics.filter(key => !['timing', 'location', 'radiation'].includes(key) && !history.includes(key)).map(key => <option key={key} value={key}>{topicLabel(key)}</option>)}
            </select></label>
          </div>
          <div className="teacher-wide teacher-fields">
            <h3>Examination findings</h3>
            {exams.map(key => <div className="teacher-fields" key={key}>
              <label className="teacher-field">{options?.exams.find(exam => exam.id === key)?.label}<textarea name={'exam-' + key} maxLength={2000} rows={2} required /></label>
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
          <button className="teacher-primary" type="submit" disabled={!options || saving}>{saving ? 'Publishing…' : 'Publish patient case'}</button>
        </fieldset>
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
      {published && <p role="status">{published.patient_name} is available in Student mode.</p>}
    </section>
  </div>;
}
