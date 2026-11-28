import type { PatientAsset } from '../patientAssets';
import PatientModel, { type PatientExpression } from './PatientModel';
import AvatarVideo from './AvatarVideo';
import type { AvatarSession } from '../avatar/useAvatarSession';

interface PatientPortraitProps {
  asset: PatientAsset;
  name: string;
  connected: boolean;
  speaking: boolean;
  expression?: PatientExpression;
  /** False while the microphone is off or unavailable, so the patient is not shown as listening. */
  listening?: boolean;
  /** The video patient, shown over the 3D patient once it is streaming. */
  avatar?: AvatarSession;
}

export default function PatientPortrait({ asset, name, connected, speaking, expression, listening = true, avatar }: PatientPortraitProps) {
  const video = Boolean(avatar?.enabled && avatar.showing);
  return (
    <div className={`portrait-stage ${speaking ? 'is-speaking' : ''} ${connected ? 'is-connected' : ''} ${video ? 'has-video' : ''}`}>
      <div className="portrait-halo" aria-hidden="true" />
      <PatientModel asset={asset} view="face" name={name} expression={expression} speaking={speaking} />
      {avatar?.enabled && <AvatarVideo session={avatar} />}
      {connected && <span className="patient-state">{speaking ? '● Speaking' : listening ? '● Listening' : '● Ready'}</span>}
    </div>
  );
}
