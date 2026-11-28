import type { TranscriptLine } from './types';

/** The part of a line to show right now: patient lines follow their audio, everything else shows in full. */
export const visibleText = (line?: Pick<TranscriptLine, 'text' | 'revealed'>) =>
  line ? (line.revealed === undefined ? line.text : line.text.slice(0, line.revealed)) : '';

/** Characters to show at `fraction` of the audio, a little ahead of the voice and ending on a whole word. */
export function revealedChars(text: string, fraction: number) {
  const target = Math.min(text.length, Math.ceil(text.length * Math.min(1, fraction + 0.04)));
  if (target >= text.length) return text.length;
  const space = text.indexOf(' ', target);
  return space === -1 ? text.length : space;
}
