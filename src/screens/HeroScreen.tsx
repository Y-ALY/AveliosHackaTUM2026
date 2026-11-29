import { useEffect, useRef, useState } from 'react';
import '@fontsource-variable/figtree';
import { modeHref } from '../roleNavigation';
import ParticleField from './ParticleField';
import './hero.css';

type Step = 'hero' | 'choose';
const stepFromHash = (): Step => location.hash === '#hero' ? 'hero' : 'choose';

/**
 * The Cue link opens the mode chooser. The particle intro remains available at #hero.
 */
export default function HeroScreen() {
  const [step, setStep] = useState<Step>(stepFromHash);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const follow = () => setStep(stepFromHash());
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => { if (step === 'choose') heading.current?.focus(); }, [step]);

  if (step === 'hero') return <main className="cue cue--hero">
    <ParticleField word="Cue" />
    <h1 className="cue-visually-hidden">Cue</h1>
    <div className="cue-hero-foot">
      <p>Practise patient interviews with a virtual patient.</p>
      <a className="cue-primary" href="#choose">Get started</a>
    </div>
  </main>;

  return <main className="cue cue--choose">
    <ParticleField density={0.6} />
    <header className="cue-bar">
      <a className="cue-wordmark" href="#hero">Cue</a>
    </header>
    <section className="cue-choose" aria-labelledby="cue-choose-title">
      <h1 id="cue-choose-title" ref={heading} tabIndex={-1}>How are you using Cue today?</h1>
      <nav className="cue-modes" aria-label="Student and teacher modes">
        <a className="cue-mode" href={modeHref('/student')} aria-labelledby="cue-student" aria-describedby="cue-student-description">
          <span className="cue-mode-name" id="cue-student">Student mode</span>
          <span className="cue-mode-text" id="cue-student-description">Interview a virtual patient, examine them, write your plan and get a debrief. Your teacher’s reviews are here too.</span>
          <span className="cue-mode-go" aria-hidden="true">Start practising</span>
        </a>
        <a className="cue-mode" href={modeHref('/teacher')} aria-labelledby="cue-teacher" aria-describedby="cue-teacher-description">
          <span className="cue-mode-name" id="cue-teacher">Teacher mode</span>
          <span className="cue-mode-text" id="cue-teacher-description">Create patient cases, review submitted consultations, grade them and send feedback to your students.</span>
          <span className="cue-mode-go" aria-hidden="true">Open the dashboard</span>
        </a>
      </nav>
    </section>
  </main>;
}
