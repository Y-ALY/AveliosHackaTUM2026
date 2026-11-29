import { useEffect, useEffectEvent, useState } from 'react';
import { acknowledgeStreakLoss, getStreakStatus, type StreakStatus } from '../stats/store';
import { formatCountdown } from './countdown';
import './streak.css';

const minute = 60_000;

export function StreakBadge({ now }: { now?: Date }) {
  const [clock, setClock] = useState(() => new Date());
  const [shownLoss, setShownLoss] = useState<{ status: StreakStatus; until: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const current = getStreakStatus(now ?? clock);
  const status = current.state === 'none' && shownLoss && clock.getTime() < shownLoss.until
    ? shownLoss.status : current;
  const lossDeadline = status.state === 'lost' ? status.deadline?.getTime() : undefined;

  useEffect(() => {
    if (now) return;
    const tick = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(tick);
  }, [now]);

  const rememberLoss = useEffectEvent(() => setShownLoss({ status, until: Date.now() + minute }));
  useEffect(() => {
    if (lossDeadline === undefined) return;
    rememberLoss();
    acknowledgeStreakLoss(new Date(lossDeadline));
    const timeout = window.setTimeout(() => setShownLoss(null), minute);
    return () => window.clearTimeout(timeout);
  }, [lossDeadline]);

  const title = status.days ? `${status.days}-day streak` : status.state === 'lost' ? 'Streak ended' : 'No active streak';
  const { digits, spoken } = formatCountdown(status.msLeft);
  const timerPrefix = status.activeToday ? 'Practiced today. Next day in ' : '';
  const timerSuffix = status.activeToday ? '' : ' left to keep it';
  const detail = status.state === 'lost'
    ? 'You can start a new streak today.'
    : 'Finish a consultation to start.';
  const announce = useEffectEvent(() => {
    setAnnouncement(`${title}. ${status.days ? `${timerPrefix}${spoken}${timerSuffix}.` : detail}`);
  });
  useEffect(() => {
    const tick = window.setInterval(() => announce(), minute);
    return () => window.clearInterval(tick);
  }, []);

  return (
    <div className="streak-badge" data-state={status.state}>
      <svg className="streak-badge__flame" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path fill="currentColor" d="M13 1.8c1 4.6-1.4 5.6-1 8.2 1.5-.5 2.7-1.6 3.4-3.1 2.3 2.1 4.1 4.6 4.1 7.9a7.5 7.5 0 1 1-15 0c0-2.7 1.6-5.7 4.3-7.9-.4 2 .1 3.2.7 3.8C9.3 6.8 12.3 5 13 1.8Z" />
        <path className="streak-badge__ember" d="M12.6 12.3c.2 2-2.9 2.9-2.9 5.3a2.3 2.3 0 0 0 4.6 0c0-1.4-.6-3-1.7-5.3Z" />
      </svg>
      <div>
        <div className="streak-badge__title">{title}</div>
        <div className="streak-badge__detail">
          {status.days ? (
            <span role="timer">
              {timerPrefix}
              <span className="streak-badge__digits">
                <span key={digits}>{digits}</span>
              </span>{timerSuffix}
            </span>
          ) : detail}
        </div>
      </div>
      <span className="streak-badge__announcement" role="status">{announcement}</span>
    </div>
  );
}
