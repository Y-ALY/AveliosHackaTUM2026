// The video patient's connection state. Pure, so the transitions are tested without a browser or a provider.
//
// idle ──connect──▶ connecting ──connected──▶ ready ◀──▶ speaking
//   ▲                   │                      │
//   │                 failed                 dropped (first time) ──▶ reconnecting ──connected──▶ ready
//   │                   ▼                      │                           │ failed
//   └──── disconnect ── error ◀── dropped (again) ◀───────────────────────┘
//
// `reason` says why the session is idle or failed, so the Talk view can offer the right action.

export const INITIAL = Object.freeze({ state: 'idle', reason: 'not_started', drops: 0 });

/** Reasons an idle session can be reopened from the Talk view, and the button label for each. */
export const RECONNECT_LABELS = Object.freeze({
  inactive: 'Resume video',
  ended: 'Reconnect video',
  failed: 'Retry video',
});

export function transition(current, event) {
  switch (event.type) {
    case 'connect':
      return current.state === 'idle' || current.state === 'error'
        ? { state: 'connecting', reason: undefined, drops: 0 } : current;
    case 'connected':
      return current.state === 'connecting' || current.state === 'reconnecting'
        ? { ...current, state: 'ready', reason: undefined } : current;
    case 'speak':
      return current.state === 'ready' ? { ...current, state: 'speaking' } : current;
    case 'silent':
      return current.state === 'speaking' ? { ...current, state: 'ready' } : current;
    case 'dropped':
      // One automatic reconnect per session; a second drop is an error the student can retry.
      if (current.state === 'ready' || current.state === 'speaking') {
        return current.drops < 1 ? { state: 'reconnecting', reason: undefined, drops: current.drops + 1 }
          : { state: 'error', reason: 'failed', drops: current.drops + 1 };
      }
      return current.state === 'reconnecting' ? { ...current, state: 'error', reason: 'failed' } : current;
    case 'failed':
      return current.state === 'idle' ? current : { ...current, state: 'error', reason: event.reason ?? 'failed' };
    case 'disconnect':
      return { state: 'idle', reason: event.reason ?? 'closed', drops: 0 };
    default:
      return current;
  }
}

/** Whether replies should go to the video patient. */
export const accepting = machine => machine.state === 'ready' || machine.state === 'speaking';
