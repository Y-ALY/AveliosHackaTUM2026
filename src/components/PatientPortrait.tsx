import { useEffect, useState } from 'react';
import type { Expression } from '../personas';
export default function PatientPortrait({ personaId, name, connected, speaking, expression = 'neutral', showIllustration = true }: { personaId: string; name: string; connected: boolean; speaking: boolean; showIllustration?: boolean; expression?: Expression }) {
  const [entered, setEntered] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setEntered(connected), 30); return () => clearTimeout(timer); }, [connected]);
  return <div className={`portrait-stage ${speaking ? 'is-speaking' : ''}`}>
    <div className="portrait-halo" />
    {showIllustration && <div className={`patient-figure ${entered ? 'entered' : ''}`}>
      <img className="full-patient" src={`/patients/${personaId}/full.png`} alt={`${name}, your virtual patient`} />
      <img className="expression-portrait" src={`/patients/${personaId}/${expression}.png`} alt={`${expression} expression`} onError={e => { e.currentTarget.style.visibility = 'hidden'; }} onLoad={e => { e.currentTarget.style.visibility = 'visible'; }} />
    </div>}
    {connected && !showIllustration && <div className="portrait-idle">{name}</div>}
    {!connected && <div className="portrait-idle">Your patient is ready.<br/><span>Take a moment, then begin.</span></div>}
    {connected && <span className="patient-state">{speaking ? '● Speaking' : '● Listening'}</span>}
  </div>;
}
