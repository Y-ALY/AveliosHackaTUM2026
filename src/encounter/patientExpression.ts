import { dialogueAffect, examAffect, type PatientAffect } from '../../shared/patient-affect.js';
import type { LogEvent, PatientVoice } from '../voice/types';

export function patientExpression(log: LogEvent[], reaction?: Parameters<typeof examAffect>[0], question?: string): PatientAffect {
  const exam = examAffect(reaction);
  if (exam !== 'neutral') return exam;
  const lastRated = latestTrustTurn(log);
  if (question) return dialogueAffect(question, undefined, lastRated?.trustAfter);
  // The patient's latest line can carry its own expression, such as distress on hearing bad news.
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].speaker !== 'patient') continue;
    const affect = log[i].affect;
    if (affect && affect !== 'neutral') return affect;
    break;
  }
  return dialogueAffect(lastRated?.text, lastRated?.feedbackFlag, lastRated?.trustAfter);
}

export function latestTrustTurn(log: LogEvent[]) {
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].trustAfter !== undefined) return log[i];
  }
}

export function pendingQuestion(voice: PatientVoice) {
  const line = voice.transcript.at(-1);
  return voice.waitingForReply && line?.speaker === 'student' && line.final ? line.text : undefined;
}
