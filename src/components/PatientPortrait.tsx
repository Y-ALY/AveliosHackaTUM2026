import type { PatientAsset } from '../patientAssets';
import PatientModel from './PatientModel';

interface PatientPortraitProps {
  asset: PatientAsset;
  name: string;
  connected: boolean;
  speaking: boolean;
}

export default function PatientPortrait({ asset, name, connected, speaking }: PatientPortraitProps) {
  return (
    <div className={`portrait-stage ${speaking ? 'is-speaking' : ''} ${connected ? 'is-connected' : ''}`}>
      <div className="portrait-halo" aria-hidden="true" />
      <PatientModel asset={asset} view="face" name={name} />
      {connected && <span className="patient-state">{speaking ? '● Speaking' : '● Listening'}</span>}
    </div>
  );
}
