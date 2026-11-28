import { RECONNECT_LABELS } from '../avatar/machine.js';
import type { AvatarSession } from '../avatar/useAvatarSession';

const LABELS = {
  connecting: 'Video patient connecting…',
  reconnecting: 'Video patient reconnecting…',
  ready: 'Video patient',
  speaking: 'Video patient',
} as const;

/** The video patient's state beside the latency badge, with the one action that state needs. */
export default function AvatarStatus({ session }: { session: AvatarSession }) {
  const { machine } = session;
  if (!session.enabled) return null;
  const paused = machine.state === 'error' || (machine.state === 'idle' && machine.reason && machine.reason in RECONNECT_LABELS);
  if (!paused && machine.state === 'idle') return null;
  const label = paused
    ? machine.reason === 'inactive' ? 'Video paused while idle'
      : machine.reason === 'ended' ? 'Video session ended' : 'Video unavailable · audio continues'
    : LABELS[machine.state as keyof typeof LABELS];
  return <span className="avatar-status" data-state={machine.state} role="status">
    <span className="avatar-dot" aria-hidden="true" />{label}
    {paused && <button type="button" onClick={session.reconnect}>{RECONNECT_LABELS[machine.reason ?? 'failed'] ?? 'Retry video'}</button>}
    {!paused && session.soundBlocked && <button type="button" onClick={session.enableSound}>Turn on sound</button>}
  </span>;
}
