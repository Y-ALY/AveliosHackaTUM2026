import { useEffect, useRef, useState } from 'react';
import '@fontsource-variable/figtree';
import ParticleField from './ParticleField';
import './hero.css';

type Step = 'hero' | 'choose';
const stepFromHash = (): Step => location.hash === '#choose' ? 'choose' : 'hero';

/**
 * Cue's front door: the name in particles, then a choice between student and teacher mode.
 * The choice has its own address (#choose), so Back returns to the name.
 */
export default function HeroScreen({ onStudent, onTeacher }: { onStudent(): void; onTeacher(): void }) {
  const [step, setStep] = useState<Step>(stepFromHash);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const follow = () => setStep(stepFromHash());
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => { if (step === 'choose') heading.current?.focus(); }, [step]);

  const leave = (next: () => void) => {
    // Leave the landing addresses behind so the app's own screens start clean.
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    next();
  };

  if (step === 'hero') return <main className="cue cue--hero">
    <ParticleField word="Cue" />
    <h1 className="cue-visually-hidden">Cue</h1>
    <div className="cue-hero-foot">
      <p>Practise patient interviews with a virtual patient.</p>
      <button type="button" className="cue-primary" onClick={() => { location.hash = 'choose'; }}>Get started</button>
    </div>
  </main>;

  return <main className="cue cue--choose">
    <ParticleField density={0.6} />
    <header className="cue-bar">
      <a className="cue-wordmark" href="#" onClick={event => { event.preventDefault(); history.back(); }}>Cue</a>
    </header>
    <section className="cue-choose" aria-labelledby="cue-choose-title">
      <h1 id="cue-choose-title" ref={heading} tabIndex={-1}>How are you using Cue today?</h1>
      <div className="cue-modes">
        <button type="button" className="cue-mode" onClick={() => leave(onStudent)}>
          <span className="cue-mode-name">Student mode</span>
          <span className="cue-mode-text">Interview a virtual patient, examine them, write your plan and get a debrief. Your teacher’s reviews are here too.</span>
          <span className="cue-mode-go" aria-hidden="true">Start practising</span>
        </button>
        <button type="button" className="cue-mode" onClick={() => leave(onTeacher)}>
          <span className="cue-mode-name">Teacher mode</span>
          <span className="cue-mode-text">Create patient cases, review submitted consultations, grade them and send feedback to your students.</span>
          <span className="cue-mode-go" aria-hidden="true">Open the dashboard</span>
        </button>
      </div>
    </section>
  </main>;
}
