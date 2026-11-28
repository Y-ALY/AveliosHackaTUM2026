import { useEffect, useState, type RefObject } from 'react';

export default function FullscreenButton({ target, label }: { target: RefObject<HTMLElement | null>; label: string }) {
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === target.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [target]);
  const toggle = async () => {
    setError('');
    try {
      if (document.fullscreenElement === target.current) await document.exitFullscreen();
      else if (target.current?.requestFullscreen) await target.current.requestFullscreen();
      else setError('Fullscreen is unavailable in this browser.');
    } catch { setError('Could not change fullscreen. Please try again.'); }
  };
  return <div className="fullscreen-control">
    <button type="button" className="secondary fullscreen-button" aria-label={`${fullscreen ? 'Exit' : 'Open'} ${label} fullscreen`} aria-pressed={fullscreen} title={fullscreen ? 'Exit fullscreen (Esc)' : `Fullscreen ${label}`} onClick={() => void toggle()}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={fullscreen ? 'M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6'} /></svg>
      <span>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</span>
    </button>
    {error && <span className="fullscreen-error" role="status">{error}</span>}
  </div>;
}
