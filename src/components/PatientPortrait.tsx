import { useEffect, useRef, useState } from 'react';
import type { PatientAsset } from '../patientAssets';
import PatientModel from './PatientModel';

interface PatientPortraitProps {
  asset: PatientAsset;
  name: string;
  connected: boolean;
  speaking: boolean;
  listening: boolean;
}

/** How long the full-body walk-in shows before the camera settles on the face. */
const WALK_IN_MS = 3200;

export default function PatientPortrait({ asset, name, connected, speaking, listening }: PatientPortraitProps) {
  // Walk-in: when the interview starts, the full body slides in while the greeting plays, then cuts to the face.
  const [walkingIn, setWalkingIn] = useState(false);
  const wasConnected = useRef(connected);
  useEffect(() => {
    const started = connected && !wasConnected.current;
    wasConnected.current = connected;
    if (!started) { if (!connected) setWalkingIn(false); return; }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    setWalkingIn(true);
    const timer = setTimeout(() => setWalkingIn(false), WALK_IN_MS);
    return () => clearTimeout(timer);
  }, [connected]);

  return (
    <div className={`portrait-stage ${speaking ? 'is-speaking' : ''} ${walkingIn ? 'walk-in' : ''}`}>
      <div className="portrait-halo" aria-hidden="true" />
      <PatientModel asset={asset} view={walkingIn ? 'body' : 'face'} name={name} speaking={speaking} />
      {connected && <span className="patient-state">{speaking ? '● Speaking' : listening ? '● Listening' : '● Ready'}</span>}
    </div>
  );
}
