import { dialogueAffect, examAffect, type PatientAffect } from '../../shared/patient-affect.js';
import type { LogEvent, PatientVoice } from '../voice/types';

export function patientExpression(log: LogEvent[], reaction?: Parameters<typeof examAffect>[0], question?: string, caseId?: string): PatientAffect {
  const exam = examAffect(reaction, caseId);
  if (exam !== 'neutral') return exam;
  const lastRated = latestTrustTurn(log);
  if (question) return dialogueAffect(question, undefined, lastRated?.trustAfter);
  // Dialogue can change the resting expression. Exam pain lasts only for the exam reaction.
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].speaker !== 'patient' || !log[i].interpreter) continue;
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
