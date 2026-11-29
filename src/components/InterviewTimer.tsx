import { useEffect, useState } from 'react';
export default function InterviewTimer({ startedAt, endedAt }: { startedAt: number | null; endedAt: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!startedAt || endedAt) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [startedAt, endedAt]);
  const seconds = startedAt ? Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1000)) : 0;
  return <div className="timer" role="timer" aria-label="Elapsed time" title="Elapsed time (minutes:seconds)">
    <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" />
    </svg>
    <time dateTime={`PT${seconds}S`}>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</time>
  </div>;
}
