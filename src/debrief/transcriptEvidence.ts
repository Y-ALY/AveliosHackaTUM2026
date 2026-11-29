import type { TranscriptRef } from '../encounter/evaluation';
import type { TranscriptLine, LogEvent } from '../voice/types';

export function isDeliveredLine(line: TranscriptLine, voice: boolean): boolean {
  return line.final && Boolean(line.text.trim()) && (!voice || line.speaker !== 'patient' || line.delivery === 'spoken' || line.delivery === 'case-text');
}

/** An exchange ID links a submitted student line to its confirmed case sequence, even after an exam or failed request. */
export function deliveredTranscript(transcript: TranscriptLine[], log: LogEvent[], voice: boolean) {
  const sequences = new Map(log.flatMap(event => event.speaker === 'patient' && event.exchangeId && event.caseSequence != null
    ? [[event.exchangeId, event.caseSequence] as const] : []));
  return transcript.flatMap(line => {
    if (!isDeliveredLine(line, voice)) return [];
    const sequence = line.caseSequence ?? (line.exchangeId ? sequences.get(line.exchangeId) : undefined);
    if (sequence === undefined) return [];
    const ref: TranscriptRef = { sequence, speaker: line.speaker };
    return [{ ref, text: line.text, id: line.id }];
  });
}
