import { Fragment, useRef } from 'react';

export type AnnotationTool = 'highlight' | 'strike' | 'comment';
export type Speaker = 'student' | 'patient';
export type Passage = { sequence: number; speaker: Speaker; start: number; end: number };
/** note: what the student could have said instead. follow_up: the teacher's comment on the passage. */
export type TranscriptAnnotation = Passage & { id: string; kind: AnnotationTool; note: string; follow_up?: string };

export const annotationLabels = { highlight: 'Highlight', strike: 'Strikethrough', comment: 'Comment' } as const;

// Count characters from the start of the utterance even when earlier annotations split it into spans.
export function selectedPassage(): Passage | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const container = range.commonAncestorContainer;
  const text = (container instanceof Element ? container : container.parentElement)
    ?.closest<HTMLElement>('[data-transcript-text]');
  if (!text || !text.contains(range.startContainer) || !text.contains(range.endContainer)) return null;
  const quote = range.toString();
  if (!quote.trim()) return null;
  const prefix = document.createRange();
  prefix.selectNodeContents(text);
  prefix.setEnd(range.startContainer, range.startOffset);
  const offset = prefix.toString().length;
  return {
    sequence: Number(text.dataset.sequence),
    speaker: text.dataset.speaker as Speaker,
    start: offset + quote.length - quote.trimStart().length,
    end: offset + quote.trimEnd().length,
  };
}

export const marksOn = (annotations: TranscriptAnnotation[], sequence: number, speaker: Speaker, text: string) =>
  annotations.filter(mark => mark.sequence === sequence && mark.speaker === speaker && mark.start < text.length && mark.end <= text.length);

export default function TranscriptLine({ sequence, speaker, text, annotations, activeId, onSelect, onOpen }: {
  sequence: number;
  speaker: Speaker;
  text: string;
  annotations: TranscriptAnnotation[];
  activeId?: string;
  onSelect(): void;
  onOpen(annotation: TranscriptAnnotation): void;
}) {
  const selectedWithMouse = useRef(false);
  const marks = marksOn(annotations, sequence, speaker, text);
  const boundaries = [...new Set([0, text.length, ...marks.flatMap(mark => [mark.start, mark.end])])].sort((a, b) => a - b);
  return <span className="review-quote" data-transcript-text data-sequence={sequence} data-speaker={speaker}
    onMouseDown={() => { selectedWithMouse.current = false; }}
    onMouseUp={() => {
      selectedWithMouse.current = window.getSelection()?.isCollapsed === false;
      onSelect();
    }} onKeyUp={onSelect}>
    {boundaries.slice(0, -1).map((start, index) => {
      const end = boundaries[index + 1];
      const excerpt = text.slice(start, end);
      const covering = marks.filter(mark => mark.start <= start && mark.end >= end);
      if (!covering.length) return <Fragment key={start}>{excerpt}</Fragment>;
      const target = covering.find(mark => mark.id === activeId) ?? covering.find(mark => mark.kind === 'comment') ?? covering[0];
      // A struck passage with suggested wording reads like a tracked change: the replacement follows the last struck words.
      // It is drawn by CSS from data-insert, so it never becomes part of the selectable transcript text.
      const replacement = covering.find(mark => mark.kind === 'strike' && mark.end === end && mark.note.trim());
      return <span key={start} className="review-annotated-text"
        data-highlight={covering.some(mark => mark.kind === 'highlight')}
        data-strike={covering.some(mark => mark.kind === 'strike')}
        data-comment={covering.some(mark => mark.kind === 'comment')}
        data-active={covering.some(mark => mark.id === activeId)}
        data-insert={replacement ? ` ${replacement.note.trim()}` : undefined}
        onClick={() => { if (!selectedWithMouse.current && window.getSelection()?.isCollapsed) onOpen(target); }}>{excerpt}</span>;
    })}
  </span>;
}
