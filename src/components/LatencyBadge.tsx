import type { TurnLatency } from '../voice/types';
export default function LatencyBadge({ latencies, live }: { latencies: TurnLatency[]; live: boolean }) {
  const values = latencies.map(l => l.ms).filter(Number.isFinite).sort((a, b) => a - b);
  const last = latencies.at(-1)?.ms;
  const middle = Math.floor(values.length / 2);
  const median = values.length ? (values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2) : undefined;
  const color = (n?: number) => n === undefined ? '' : n < 800 ? 'good' : n < 1500 ? 'amber' : 'slow';
  return <div className="latency-badge" aria-label="Response latency"><span>{live ? "Speech end to audio" : "Case reply"}</span><span className={color(last)}>● Last <strong>{last === undefined ? '—' : `${Math.round(last)} ms`}</strong></span><span className={color(median)}>Median <strong>{median === undefined ? '—' : `${Math.round(median)} ms`}</strong></span></div>;
}
