import type { TurnLatency } from '../voice/types';

export default function LatencyBadge({ latencies, live }: { latencies: TurnLatency[]; live: boolean }) {
  const sample = latencies.at(-1);
  const values = latencies
    .filter(item => !live || item.inputOrigin === sample?.inputOrigin)
    .map(item => item.ms).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sample || !values.length) return null;
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  const label = live ? (sample.inputOrigin === 'voice' ? 'Speech end to playback' : 'Keyboard to playback') : 'Case reply';
  const color = (ms: number) => ms < 800 ? 'good' : ms < 1500 ? 'amber' : 'slow';
  return <div className="latency-badge" aria-label="Response latency">
    <span>{label}</span>
    <span className={color(sample.ms)}>Last <strong>{Math.round(sample.ms)} ms</strong></span>
    <span className={color(median)}>Median <strong>{Math.round(median)} ms</strong></span>
  </div>;
}
