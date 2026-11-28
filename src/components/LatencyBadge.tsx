import type { TurnLatency } from '../voice/types';

/** The spec's single 13 px chip. Live voice names the input the last delay was measured from. */
export default function LatencyBadge({ latencies, live = false }: { latencies: TurnLatency[]; live?: boolean }) {
  const sample = latencies.at(-1);
  const last = sample?.ms;
  const label = live && sample ? (sample.inputOrigin === 'voice' ? 'Response delay (speech)' : 'Response delay (keyboard)') : 'Response delay';
  return <div className="latency-badge t-label" aria-label={label}>{label} · {last === undefined || !Number.isFinite(last) ? '—' : `${Math.round(last)} ms`}</div>;
}
