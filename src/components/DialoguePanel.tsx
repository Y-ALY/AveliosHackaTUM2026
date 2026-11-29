import { useLayoutEffect, useRef, useState } from 'react';
import FullscreenButton from './FullscreenButton';
import type { TranscriptLine } from '../voice/types';
import { visibleText } from '../voice/visibleText';
export default function DialoguePanel({ lines, onQuote }: { lines: TranscriptLine[]; onQuote?: (line: TranscriptLine) => void }) {
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [paused, setPaused] = useState(false);
  const jump = () => { following.current = true; setPaused(false); if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; };
  useLayoutEffect(() => { if (following.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [lines]);
  const Line = onQuote ? 'button' : 'div';
  return <section ref={panel} className="panel dialogue-panel" aria-label={onQuote ? 'Live transcript' : 'Consultation transcript'}>
    <div className="panel-heading"><h2>Conversation</h2></div>
    <div ref={scroll} className="transcript" onScroll={() => { const el = scroll.current!; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; setPaused(!following.current); }}>
      {lines.length === 0 && <div className="empty-transcript"><span className="conversation-mark">“</span><h3>A conversation starts here.</h3><p>Introduce yourself, listen closely, and give your patient room to speak.</p></div>}
      {lines.map(line => <Line key={line.id} className={`transcript-line ${line.speaker} ${line.final ? '' : 'streaming'}`}
        {...(onQuote && { type: 'button' as const, onClick: () => onQuote(line), disabled: !visibleText(line), title: 'Add this quote to clinical notes' })}>
        <span className="speaker">{line.speaker === 'student' ? 'You' : line.speaker === 'companion' ? line.name ?? 'Companion' : 'Patient'}{!line.final ? <span> · speaking</span> : line.delivery === 'interrupted' ? <span> · interrupted</span>
          : line.delivery === 'pending' ? <span> · audio pending</span>
            : line.delivery === 'text-only' ? <span> · text only</span> : null}</span>
        <span className="utterance">{visibleText(line) || '…'}</span>
      </Line>)}
    </div>
    <div className="panel-footer dialogue-footer">
      <span>{paused ? <button className="text-button" onClick={jump}>{onQuote ? '↓ Return to live conversation' : '↓ Jump to latest'}</button>
        : onQuote && 'Click a line to quote'}</span>
      <FullscreenButton target={panel} label="conversation" />
    </div>
  </section>;
}
