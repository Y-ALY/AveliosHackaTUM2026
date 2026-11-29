import { communicationCue, INITIAL_TRUST } from './trust.js';
import levels from './trust-levels.json' with { type: 'json' };
import personas from './persona-cards.json' with { type: 'json' };

export function trustAffect(trust = INITIAL_TRUST) {
  if (trust < levels.withdrawnBelow) return 'withdrawn';
  if (trust < INITIAL_TRUST) return 'guarded';
  if (trust >= levels.volunteersAt) return 'relaxed';
  return trust >= INITIAL_TRUST + 3 ? 'open' : 'neutral';
}

export function dialogueAffect(text = '', feedback, trust = INITIAL_TRUST) {
  const baseline = trustAffect(trust);
  const cue = communicationCue(text)?.flag;
  if (feedback === 'reluctance_after_blame' || feedback === 'reluctance_after_interruption') return 'distressed';
  if (cue === 'disrespect' || cue === 'unprofessional' || feedback === 'cut_off_thought') return 'annoyed';
  if (cue === 'off_topic' || (feedback === 'possible_blame' && text.trim())) {
    return baseline === 'withdrawn' ? baseline : 'guarded';
  }
  if (feedback === 'specific_acknowledgment' || cue === 'repair' || cue === 'rapport') {
    if (baseline === 'withdrawn') return 'guarded';
    return baseline === 'relaxed' ? baseline : 'open';
  }
  return baseline;
}

export function examAffect({ pain_score, expression } = {}, patientId) {
  if (pain_score >= 7) {
    return pain_score <= 8 && personas[patientId]?.painExpression === 'restrained' ? 'wince' : 'distressed';
  }
  if (pain_score >= 4 || expression === 'wince') return 'wince';
  return expression === 'concerned' ? 'distressed' : 'neutral';
}

const delivery = {
  neutral: { rate: 1, pitch: 1, gain: 1, pause: 0, direction: '' },
  annoyed: { rate: 1.08, pitch: .89, gain: .98, pause: 210,
    direction: 'Sound irritated but controlled. Use clipped phrasing, a lower pitch, and firm endings.' },
  guarded: { rate: .93, pitch: .95, gain: .86, pause: 110,
    direction: 'Sound guarded and a little hesitant. Keep your voice quiet and your answers measured.' },
  withdrawn: { rate: .84, pitch: .91, gain: .80, pause: 240,
    direction: 'Sound withdrawn. Pause before speaking and deliver the words quietly and with minimal inflection.' },
  open: { rate: .98, pitch: 1.05, gain: 1, pause: 65,
    direction: 'Sound more at ease. Use a warm, gentle tone and unhurried phrasing.' },
  relaxed: { rate: 1.02, pitch: 1.08, gain: 1, pause: 35,
    direction: 'Sound comfortable and engaged. Speak warmly and let the phrasing flow naturally.' },
  wince: { rate: .94, pitch: 1.06, gain: .95, pause: 165, direction: '' },
  distressed: { rate: .86, pitch: 1.12, gain: .90, pause: 290,
    direction: 'Sound upset and hesitant. Leave a beat between thoughts and keep the words clear.' },
};

export function affectDelivery(affect) {
  return delivery[affect ?? 'neutral'];
}
