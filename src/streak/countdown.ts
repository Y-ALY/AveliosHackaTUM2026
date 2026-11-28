export function formatCountdown(msLeft: number): { digits: string; spoken: string } {
  const seconds = Math.min(3599, Math.ceil(msLeft / 1000));
  const totalMinutes = Math.ceil(msLeft / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const digits = msLeft < 3_600_000
    ? `0:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    : `${hours} h${minutes ? ` ${minutes} min` : ''}`;
  const spoken = msLeft < 60_000 ? 'Less than a minute' : [
    hours && `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    minutes && `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
  ].filter(Boolean).join(' ');
  return { digits, spoken };
}
