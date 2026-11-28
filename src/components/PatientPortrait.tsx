import type { PatientAsset } from '../patientAssets';
import PatientModel, { type PatientExpression } from './PatientModel';

interface PatientPortraitProps {
  asset: PatientAsset;
  name: string;
  connected: boolean;
  speaking: boolean;
  expression?: PatientExpression;
}

export default function PatientPortrait({ asset, name, connected, speaking, expression }: PatientPortraitProps) {
  return (
    <div className={`portrait-stage ${speaking ? 'is-speaking' : ''} ${connected ? 'is-connected' : ''}`}>
      <div className="portrait-halo" aria-hidden="true" />
      <PatientModel asset={asset} view="face" name={name} expression={expression} speaking={speaking} />
      {connected && <span className="patient-state">{speaking ? '● Speaking' : '● Listening'}</span>}
    </div>
  );
}
