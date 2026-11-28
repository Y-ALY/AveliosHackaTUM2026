import { useEffect, useState } from 'react';
export default function InterviewTimer({ startedAt, endedAt }: { startedAt: number | null; endedAt: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!startedAt || endedAt) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [startedAt, endedAt]);
  const seconds = startedAt ? Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1000)) : 0;
  return <div className="timer" aria-label="Interview duration"><span>STATION TIME</span><strong>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</strong></div>;
}
