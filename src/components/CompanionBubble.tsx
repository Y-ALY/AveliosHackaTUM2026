import type { TranscriptLine } from '../voice/types';
import './companionBubble.css';

export default function CompanionBubble({ transcript, onQuote }: {
  transcript: TranscriptLine[];
  onQuote(line: TranscriptLine): void;
}) {
  const line = transcript.at(-1);
  return <div className="companion-bubble-slot" aria-live="polite" aria-atomic="true">
    {line?.speaker === 'companion' && <button key={line.id} type="button"
      className="companion-bubble current-companion" title="Add this quote to clinical notes" onClick={() => onQuote(line)}>
      <strong>{line.name ?? 'Companion'}</strong>
      <span>{line.text}</span>
    </button>}
  </div>;
}
