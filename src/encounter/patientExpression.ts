import { INITIAL_TRUST } from '../../shared/trust.js';
import type { PatientExpression } from '../components/PatientModel';
import type { LogEvent } from '../voice/types';
import type { Reply } from './api';

export function patientExpression(log: LogEvent[], reaction?: Reply['expression']): PatientExpression {
  if (reaction === 'wince') return 'wince';
  if (reaction === 'concerned') return 'distressed';

  for (let i = log.length - 1; i >= 0; i--) {
    const turn = log[i];
    if (turn.trustAfter === undefined) continue;
    if (turn.feedbackFlag === 'reluctance_after_blame' || turn.feedbackFlag === 'reluctance_after_interruption') {
      return 'distressed';
    }
    if (turn.trustAfter < INITIAL_TRUST) return 'guarded';
    if (turn.trustAfter > INITIAL_TRUST) return 'open';
    break;
  }
  return 'neutral';
}
