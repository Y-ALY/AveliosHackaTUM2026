import type { PatientAsset } from '../patientAssets';
import PatientModel, { type PatientExpression } from './PatientModel';

interface PatientPortraitProps {
  asset: PatientAsset;
  name: string;
  connected: boolean;
  speaking: boolean;
  mouthPose?: () => readonly number[];
  expression?: PatientExpression;
  /** False while the microphone is off or unavailable, so the patient is not shown as listening. */
  listening?: boolean;
}

export default function PatientPortrait({ asset, name, connected, speaking, mouthPose, expression, listening = true }: PatientPortraitProps) {
  return (
    <div className={`portrait-stage ${speaking ? 'is-speaking' : ''} ${connected ? 'is-connected' : ''}`}>
      <div className="portrait-halo" aria-hidden="true" />
      <PatientModel asset={asset} view="face" name={name} expression={expression} speaking={speaking} mouthPose={mouthPose} />
      {connected && <span className="patient-state">{speaking ? '● Speaking' : listening ? '● Listening' : '● Ready'}</span>}
    </div>
  );
}
