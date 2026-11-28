import { dialogueAffect, examAffect, type PatientAffect } from '../../shared/patient-affect.js';
import type { LogEvent, PatientVoice } from '../voice/types';

export function patientExpression(log: LogEvent[], reaction?: Parameters<typeof examAffect>[0], question?: string): PatientAffect {
  const exam = examAffect(reaction);
  if (exam !== 'neutral') return exam;
  const immediate = dialogueAffect(question);
  if (immediate !== 'neutral') return immediate;
  // The patient's latest line can carry its own expression, such as distress on hearing bad news.
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].speaker !== 'patient') continue;
    const affect = log[i].affect;
    if (affect && affect !== 'neutral') return affect;
    break;
  }
  for (let i = log.length - 1; i >= 0; i--) {
    const turn = log[i];
    if (turn.trustAfter === undefined) continue;
    return dialogueAffect(turn.text, turn.feedbackFlag, turn.trustAfter);
  }
  return 'neutral';
}

export function pendingQuestion(voice: PatientVoice) {
  const line = voice.transcript.at(-1);
  return voice.waitingForReply && line?.speaker === 'student' && line.final ? line.text : undefined;
}
