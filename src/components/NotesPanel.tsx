import { useEffect, useId, useState } from 'react';

export const NOTES_KEY = 'avelios.interview.notes';
export function readSavedNotes(key = NOTES_KEY): string {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}
export interface NotesPanelProps { notes: string; onNotesChange: (notes: string) => void; storageKey?: string }
// Reusable on the exam screen: keep the notes value in the shared session owner.
export default function NotesPanel({ notes, onNotesChange, storageKey = NOTES_KEY }: NotesPanelProps) {
  const id = useId();
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    try { localStorage.setItem(storageKey, notes); setSaved(true); } catch { setSaved(false); }
  }, [notes, storageKey]);
  return <aside className="panel notes-panel">
    <div className="panel-heading"><h2><label htmlFor={id}>Clinical notes</label></h2><span className="small-tag">PRIVATE</span></div>
    <p className="panel-hint">Capture what matters. Click a transcript line to add a quote.</p>
    <textarea id={id} value={notes} onChange={e => onNotesChange(e.target.value)} placeholder={'Presenting concern\n\nHistory of presenting concern\n\nMedical history & medications\n\nQuestions to follow up'} spellCheck />
    <div className="panel-footer" role="status">{saved ? '✓ Saved on this device' : 'Storage unavailable · notes kept for this session'}</div>
  </aside>;
}
