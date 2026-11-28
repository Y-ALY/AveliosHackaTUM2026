import { useEffect, useRef, useState } from 'react';
import type { PatientAsset } from '../patientAssets';
import PatientModel, { type PatientExpression } from './PatientModel';

interface PatientPortraitProps {
  asset: PatientAsset;
  name: string;
  connected: boolean;
  speaking: boolean;
  expression?: PatientExpression;
}

/** How long the full-body walk-in shows before the camera settles on the face. */
const WALK_IN_MS = 3200;

export default function PatientPortrait({ asset, name, connected, speaking, expression }: PatientPortraitProps) {
  // Walk-in: when the interview starts, the full body slides in while the greeting plays, then cuts to the face.
  const [walkingIn, setWalkingIn] = useState(false);
  const wasConnected = useRef(connected);
  useEffect(() => {
    const started = connected && !wasConnected.current;
    wasConnected.current = connected;
    if (!started) { if (!connected) setWalkingIn(false); return; }
    const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (motionPreference?.matches) return;
    setWalkingIn(true);
    const finishWalkIn = () => setWalkingIn(false);
    const timer = setTimeout(finishWalkIn, WALK_IN_MS);
    motionPreference?.addEventListener('change', finishWalkIn, { once: true });
    return () => {
      clearTimeout(timer);
      motionPreference?.removeEventListener('change', finishWalkIn);
    };
  }, [connected]);

  return (
    <div className={`portrait-stage ${speaking ? 'is-speaking' : ''} ${walkingIn ? 'walk-in' : ''}`}>
      <div className="portrait-halo" aria-hidden="true" />
      <PatientModel asset={asset} view={walkingIn ? 'body' : 'face'} name={name} expression={expression} speaking={speaking} />
      {connected && <span className="patient-state">{speaking ? '● Speaking' : '● Listening'}</span>}
    </div>
  );
}
