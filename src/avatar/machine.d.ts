export type AvatarState = 'idle' | 'connecting' | 'ready' | 'speaking' | 'reconnecting' | 'error';
/** Why the video patient is idle or failed: `inactive` after the idle timeout, `ended` when the provider closed it,
 * `hidden` while the Talk view is not shown, `unavailable` when it is not configured for this patient. */
export type AvatarReason = 'not_started' | 'inactive' | 'ended' | 'hidden' | 'closed' | 'failed' | 'unavailable';
export interface AvatarMachine { state: AvatarState; reason?: AvatarReason; drops: number }
export type AvatarEvent =
  | { type: 'connect' } | { type: 'connected' } | { type: 'speak' } | { type: 'silent' } | { type: 'dropped' }
  | { type: 'failed'; reason?: AvatarReason } | { type: 'disconnect'; reason?: AvatarReason };
export const INITIAL: AvatarMachine;
export const RECONNECT_LABELS: Readonly<Partial<Record<AvatarReason, string>>>;
export function transition(current: AvatarMachine, event: AvatarEvent): AvatarMachine;
export function accepting(machine: AvatarMachine): boolean;
