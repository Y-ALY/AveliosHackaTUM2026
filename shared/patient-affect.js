import { INITIAL_TRUST } from './trust.js';

const insults = /\b(?:(?:you(?:'re| are| were)|(?:are|were) you) (?:just |so |such )*(?:stupid|lazy|pathetic|a liar|an idiot|being dramatic|exaggerating|faking (?:it|the pain))|(?:stop|quit) (?:complaining|whining)|shut up|you brought (?:this|it) on yourself)\b/;
const fault = /\b(?:this is|it is|it's|(?:is|was) (?:this|it|that)) (?:all )?your (?:own )?fault\b/;
const repair = /\b(?:sorry|apologi[sz]e) (?:that )?(?:for (?:interrupting|blaming|judging)|i (?:interrupted|cut you off|blamed|judged|was rude))\b/;
const reassurance = /\b(?:take your time|thank you for (?:telling me|sharing that)|we can (?:take a break|pause whenever you need))\b/;

export function dialogueAffect(text = '', feedback, trust = INITIAL_TRUST) {
  const words = text.toLowerCase().replaceAll('’', "'").replace(/“[^”]*”|"[^"]*"/g, '');
  if (feedback === 'reluctance_after_blame' || feedback === 'reluctance_after_interruption') return 'distressed';
  if (insults.test(words) || fault.test(words) || feedback === 'cut_off_thought') return 'annoyed';
  if (feedback === 'specific_acknowledgment' || repair.test(words) || reassurance.test(words)) return 'open';
  if ((feedback === 'possible_blame' && words.trim()) || trust < INITIAL_TRUST) return 'guarded';
  return trust > INITIAL_TRUST ? 'open' : 'neutral';
}

export function examAffect({ pain_score, expression } = {}) {
  if (pain_score >= 7) return 'distressed';
  if (pain_score >= 4 || expression === 'wince') return 'wince';
  return expression === 'concerned' ? 'distressed' : 'neutral';
}

const delivery = {
  neutral: { rate: 1, pitch: 1, gain: 1, pause: 0, direction: '' },
  annoyed: { rate: 1.08, pitch: .89, gain: .98, pause: 210,
    direction: 'Sound irritated but controlled. Use clipped phrasing, a lower pitch, and firm endings.' },
  guarded: { rate: .93, pitch: .95, gain: .86, pause: 110,
    direction: 'Sound guarded and a little hesitant. Keep your voice quiet and your answers measured.' },
  open: { rate: .98, pitch: 1.05, gain: 1, pause: 65,
    direction: 'Sound more at ease. Use a warm, gentle tone and unhurried phrasing.' },
  wince: { rate: .94, pitch: 1.06, gain: .95, pause: 165, direction: '' },
  distressed: { rate: .86, pitch: 1.12, gain: .90, pause: 290,
    direction: 'Sound upset and hesitant. Leave a beat between thoughts and keep the words clear.' },
};

export function affectDelivery(affect) {
  return delivery[affect ?? 'neutral'];
}
