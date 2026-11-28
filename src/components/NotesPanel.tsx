import { useEffect, useId, useRef, useState } from 'react';
import FullscreenButton from './FullscreenButton';

export const NOTES_KEY = 'avelios.interview.notes';
export function readSavedNotes(key = NOTES_KEY): string {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}
export interface NotesPanelProps { notes: string; onNotesChange: (notes: string) => void; storageKey?: string }
// Reusable on the exam screen: keep the notes value in the shared session owner.
export default function NotesPanel({ notes, onNotesChange, storageKey = NOTES_KEY }: NotesPanelProps) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    try { localStorage.setItem(storageKey, notes); setSaved(true); } catch { setSaved(false); }
  }, [notes, storageKey]);
  return <aside ref={panel} className="panel notes-panel">
    <div className="panel-heading"><h2><label htmlFor={id}>Clinical notes</label></h2><span className="small-tag">Private</span></div>
    <p className="panel-hint">Capture what matters. Click a transcript line to add a quote.</p>
    <textarea id={id} value={notes} onChange={e => onNotesChange(e.target.value)} placeholder="Type here…" spellCheck />
    <div className="panel-footer section-footer"><span role="status">{saved ? '✓ Saved on this device' : 'Storage unavailable · notes kept for this session'}</span><FullscreenButton target={panel} label="clinical notes" /></div>
  </aside>;
}
