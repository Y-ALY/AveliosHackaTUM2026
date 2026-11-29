import { useId, useRef, type ReactNode } from 'react';
import FullscreenButton from './FullscreenButton';

export interface NotesPanelProps { notes: string; onNotesChange: (notes: string) => void; saved: boolean; children?: ReactNode }
export default function NotesPanel({ notes, onNotesChange, saved, children }: NotesPanelProps) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  return <aside ref={panel} className="panel notes-panel">
    <div className="panel-heading"><h2><label htmlFor={id}>Clinical notes</label></h2></div>
    <textarea id={id} value={notes} onChange={e => onNotesChange(e.target.value)} placeholder="Type here…" spellCheck />
    {children}
    <div className="panel-footer section-footer"><span role="status">{saved ? 'Saved in this tab' : 'Storage unavailable · notes kept for this session'}</span><FullscreenButton target={panel} label="clinical notes" /></div>
  </aside>;
}
