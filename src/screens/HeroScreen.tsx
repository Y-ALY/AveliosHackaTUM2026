import { useEffect, useState } from 'react';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import { personas } from '../personas';
import './hero.css';

const nora = personas[0];

/** The landing page: what the app is, shown with the patient a student is about to interview. */
export default function HeroScreen({ onStart, onTeacher }: { onStart(): void; onTeacher(): void }) {
  const asset = getPatientAsset(nora.id);
  // One moment of motion: the student's question, then the patient's answer. Reduced motion shows both at once.
  const [answered, setAnswered] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (answered) return;
    const timer = setTimeout(() => setAnswered(true), 1400);
    return () => clearTimeout(timer);
  }, [answered]);

  return <main className="hero">
    <header className="hero-bar">
      <div className="entry-brand"><span aria-hidden="true">V</span>Virtual Interview Patient</div>
    </header>

    <section className="hero-main" aria-labelledby="hero-title">
      <div className="hero-copy">
        <h1 id="hero-title" className="visually-hidden">Practise patient interviews with a virtual patient</h1>
        <figure className="hero-exchange" aria-label={`A consultation with ${nora.name}`}>
          <blockquote className="hero-question"><p>What brings you in today?</p></blockquote>
          <blockquote className="hero-answer" data-shown={answered}>
            <p>{nora.complaint} I slipped on wet steps and caught myself with my hand.</p>
          </blockquote>
          <figcaption>{nora.name}, {nora.age}, one of the patients you can interview.</figcaption>
        </figure>
        <p className="hero-lede">Practise the consultation before the real one. Take the history by voice or text,
          examine the patient, write your plan, and get a debrief. Your teacher can review the transcript and send you feedback.</p>
        <div className="hero-actions">
          <button type="button" className="hero-start" onClick={onStart}>Start a consultation</button>
          <button type="button" className="hero-teacher" onClick={onTeacher}>I’m a teacher</button>
        </div>
      </div>
      <div className="hero-patient" aria-hidden={!asset}>
        {asset && <PatientModel asset={asset} view="face" name={nora.name} expression={answered ? 'guarded' : 'neutral'} />}
      </div>
    </section>

    <section className="hero-steps" aria-labelledby="hero-steps-title">
      <h2 id="hero-steps-title">How a consultation runs</h2>
      <ol>
        <li><strong>Talk</strong><span>Ask your questions. The patient answers only what you ask, the way a person would.</span></li>
        <li><strong>Examine</strong><span>Choose where to examine on the 3D patient and read the findings.</span></li>
        <li><strong>Plan</strong><span>Write your notes, diagnosis and management, and explain the plan to the patient.</span></li>
        <li><strong>Debrief</strong><span>See which key facts you found and missed, then submit it for your teacher to review.</span></li>
      </ol>
      <p className="hero-teachers">Teachers build their own patient cases, annotate submitted transcripts, grade them and send the review back to the student.</p>
    </section>
  </main>;
}
