import { RECONNECT_LABELS } from '../avatar/machine.js';
import type { AvatarSession } from '../avatar/useAvatarSession';

/** The video patient's state beside the latency badge, with the one action that state needs. */
export default function AvatarStatus({ session }: { session: AvatarSession }) {
  const { machine } = session;
  if (!session.enabled) return null;
  const paused = machine.state === 'error' || (machine.state === 'idle' && machine.reason && machine.reason in RECONNECT_LABELS);
  if (!paused && machine.state === 'idle') return null;
  // The test signal says what it is, so it is never taken for the video patient.
  const name = session.provider === 'fake' ? 'Video test signal' : 'Video patient';
  const label = paused
    ? machine.reason === 'inactive' ? 'Video paused while idle'
      : machine.reason === 'ended' ? 'Video session ended' : 'Video unavailable · audio continues'
    : machine.state === 'connecting' || machine.state === 'reconnecting' ? `${name} ${machine.state}…` : name;
  return <span className="avatar-status" data-state={machine.state} role="status">
    <span className="avatar-dot" aria-hidden="true" />{label}
    {paused && <button type="button" onClick={session.reconnect}>{RECONNECT_LABELS[machine.reason ?? 'failed'] ?? 'Retry video'}</button>}
    {!paused && session.soundBlocked && <button type="button" onClick={session.enableSound}>Turn on sound</button>}
  </span>;
}
