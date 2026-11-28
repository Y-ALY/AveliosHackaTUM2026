import type { TurnLatency } from '../voice/types';
export default function LatencyBadge({ latencies }: { latencies: TurnLatency[] }) {
  const last = latencies.at(-1)?.ms;
  return <div className="latency-badge t-label" aria-label="Response delay">Response delay · {last === undefined ? '—' : `${Math.round(last)} ms`}</div>;
}
