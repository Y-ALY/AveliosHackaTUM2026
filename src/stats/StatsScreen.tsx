import { useId, useState } from 'react';
import { formatPracticeTime, loadStats, sampleStats, type Stats } from './store';
import '../design-system/tokens.css';
import './stats.css';

const activityViews = ['Daily', 'Weekly', 'Cumulative'] as const;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const monthFormat = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function daysLabel(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

function consultationLabel(count: number): string {
  return `${count} ${count === 1 ? 'consultation' : 'consultations'}`;
}

function PracticeActivity({ days, now }: { days: Stats['days']; now: Date }) {
  const id = useId();
  const [active, setActive] = useState(0);
  let total = 0;
  const weeks = Array.from({ length: days.length / 7 }, (_, index) => {
    const entries = days.slice(index * 7, index * 7 + 7);
    const count = entries.reduce((sum, day) => sum + day.count, 0);
    total += count;
    return { entries, count, runningTotal: total, start: entries[0].date };
  });
  const labelFirstMonth = days.slice(0, 21).every(({ date }) => date.getDate() !== 1);
  const activeDays = days.filter(({ count }) => count > 0).length;
  const summary = `Practice activity over 53 weeks shows ${consultationLabel(total)} across ${daysLabel(activeDays)}.`;

  return (
    <section className="ds-stats-section" aria-labelledby={`${id}-title`}>
      <div className="ds-section-head">
        <h2 id={`${id}-title`}>Practice activity</h2>
        <div className="ds-seg ds-seg-quiet" role="tablist" aria-label="Activity view">
          {activityViews.map((view, index) => (
            <button
              key={view}
              id={`${id}-tab-${index}`}
              type="button"
              role="tab"
              aria-selected={active === index}
              tabIndex={active === index ? 0 : -1}
              onClick={() => setActive(index)}
              onKeyDown={event => {
                const last = activityViews.length - 1;
                let next: number;
                switch (event.key) {
                  case 'ArrowRight': next = index === last ? 0 : index + 1; break;
                  case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
                  case 'Home': next = 0; break;
                  case 'End': next = last; break;
                  default: return;
                }
                event.preventDefault();
                setActive(next);
                event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
              }}
            >{view}</button>
          ))}
        </div>
      </div>

      <div className="ds-activity-panel" role="tabpanel" aria-labelledby={`${id}-tab-${active}`}>
        <figure className="ds-heatmap">
          {active === 2 ? (
            <svg className="ds-activity-line" role="img" aria-label={summary} viewBox="0 0 53 10" preserveAspectRatio="none">
              <polyline
                points={weeks.map(({ runningTotal }, index) =>
                  `${index + 0.5},${9.5 - runningTotal / Math.max(total, 1) * 9}`).join(' ')}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          ) : (
            <div className="ds-heat-grid" data-weekly={active === 1} role="img" aria-label={summary}>
              {active === 0 ? days.map(({ date, count }) => (
                <span key={date.getTime()} data-l={Math.min(count, 3)}
                  title={date > now ? `${dateFormat.format(date)} (upcoming)` : `${dateFormat.format(date)} · ${consultationLabel(count)}`} />
              )) : weeks.map(({ start, count }) => (
                <span key={start.getTime()} data-l={Math.min(count, 3)}
                  title={`Week of ${dateFormat.format(start)} · ${consultationLabel(count)}`} />
              ))}
            </div>
          )}
          <div className="ds-heat-months" aria-hidden="true">
            {weeks.map(({ entries, start }, index) => {
              const monthStart = entries.find(({ date }) => date.getDate() === 1 && date <= now)?.date;
              const month = monthStart ?? (index === 0 && labelFirstMonth ? start : undefined);
              return month && (
                <span key={start.getTime()} style={{ gridColumn: Math.min(index + 1, weeks.length - 2) }}>{monthFormat.format(month)}</span>
              );
            })}
          </div>
          {active !== 2 && (
            <figcaption className="ds-heat-legend" aria-hidden="true">
              <span>Less</span>
              {[0, 1, 2, 3].map(level => <span key={level} className="ds-heat-cell" data-l={level} />)}
              <span>More</span>
            </figcaption>
          )}
        </figure>
        <details className="ds-details">
          <summary>Show activity as a table</summary>
          <div className="ds-activity-table">
            <table>
              <caption>Finished consultations over the last 53 weeks</caption>
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  {active === 0 && weekdays.map(day => <th key={day} scope="col">{day}</th>)}
                  <th scope="col">{active === 2 ? 'Running total' : 'Total'}</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map(({ start, entries, count, runningTotal }) => (
                  <tr key={start.getTime()}>
                    <th scope="row">{dateFormat.format(start)}</th>
                    {active === 0 && entries.map(({ date, count }) => (
                      <td key={date.getTime()}>{date > now ? '—' : count}</td>
                    ))}
                    <td>{active === 2 ? runningTotal : count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  );
}

export function StatsScreen({ studentName, onStartNext }: { studentName?: string; onStartNext(): void }) {
  const id = useId();
  const now = new Date();
  const useSample = new URLSearchParams(window.location.search).get('stats') === 'sample';
  const stats = useSample ? sampleStats() : loadStats(now);
  const name = studentName?.trim() || 'Student';
  const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0].toUpperCase()).join('');
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  const figures = [
    ['Consultations finished', stats.consultationsFinished],
    ['Practice time', formatPracticeTime(stats.practiceTimeSec)],
    ['Longest consultation', formatPracticeTime(stats.longestConsultationSec)],
    ['Longest streak', daysLabel(stats.longestStreak)],
    ['Current streak', daysLabel(stats.currentStreak)],
  ];

  return (
    <section className="ds-stats" aria-labelledby={`${id}-name`}>
      <header className="ds-stats-head">
        <span className="ds-avatar" aria-hidden="true">{initials}</span>
        <h1 id={`${id}-name`}>{name}</h1>
        <p className="ds-stats-sub">Medical student</p>
        <button className="ds-stats-button" type="button" onClick={onStartNext}>Start next consultation</button>
      </header>
      <dl className="ds-stat-strip">
        {figures.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="ds-stats-section" aria-labelledby={`${id}-consultations`}>
        <h2 id={`${id}-consultations`}>Consultations</h2>
        {stats.consultations.length ? (
          <ul className="ds-consult-list">
            {stats.consultations.map(({ patientName, caseTitle, finishedAt, durationSec, mode }, index) => {
              const date = new Date(finishedAt);
              const day = date.toDateString();
              const label = day === now.toDateString() ? 'Today' : day === yesterday ? 'Yesterday' : dateFormat.format(date);
              return (
                <li key={`${finishedAt}-${index}`}>
                  <span className="ds-consult-name">{patientName}</span>
                  <span>{caseTitle}</span>
                  <span className="ds-consult-meta">
                    <time dateTime={finishedAt}>{label}</time> · {formatPracticeTime(durationSec)} · {mode === 'voice' ? 'Voice' : 'Text'}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="ds-empty">
            <p>Your finished consultations appear here, newest first.</p>
            <button className="ds-stats-button secondary" type="button" onClick={onStartNext}>Start a consultation</button>
          </div>
        )}
      </section>
      <PracticeActivity days={stats.days} now={now} />
    </section>
  );
}
