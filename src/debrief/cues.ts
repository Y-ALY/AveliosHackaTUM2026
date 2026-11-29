// Cues: what the patient (or a companion) let slip, and whether the student picked it up.
// Shared by the student debrief ("Missed & caught cues") and the teacher review ("Cue highlights").
// Matching is keyword-based and deliberately transparent: it never changes a score.
import type { TranscriptRef } from '../encounter/evaluation';

export interface CueTurn {
  kind: string;
  sequence: number;
  student_text?: string | null;
  reply: { text: string };
  facts_revealed?: string[];
  withheld_facts?: string[];
  companion_line?: { name: string; text: string; fact_id?: string | null } | null;
}

export type PatientCueKind = 'worry' | 'hesitation' | 'aside' | 'emotion' | 'companion';
export interface PatientCue {
  id: string;
  kind: PatientCueKind;
  sequence: number;
  /** Who dropped the cue: the patient, or the companion's name. */
  speaker: string;
  quote: string;
  explored: boolean;
  /** The student's next question, when there was one. */
  followUp?: { sequence: number; text: string };
}
export interface ClinicalCue { topic: string; label: string; redFlag: boolean; sequence?: number }
export interface CueAnalysis {
  patient: PatientCue[];
  clinical: { caught: ClinicalCue[]; missed: ClinicalCue[]; unscreened: ClinicalCue[]; unconfirmed: ClinicalCue[]; unassessed: ClinicalCue[] };
}

export const CUE_LABELS: Record<PatientCueKind, string> = {
  worry: 'Worry', hesitation: 'Hesitation', aside: 'Aside', emotion: 'Feeling', companion: 'Companion',
};

const RED_FLAGS: Record<string, string> = {
  negatives: 'Red-flag screen', sensation: 'Numbness or tingling', weakness: 'Weakness', head_injury: 'Head injury',
  fever: 'Fever', radiation: 'Radiating pain', swelling: 'Swelling',
};
/** Facts that carry the patient's own worries or stakes rather than the clinical picture. */
const WORRY_FACTS = new Set(['concern', 'work_capacity']);
const FEELING = /[^.!?]*\b(worr\w*|scar\w*|afraid|nervous|fear\w*|stress\w*|anxious|dread\w*|frustrat\w*|embarrass\w*|x-?rays?|lose (?:my|the) job|probably nothing|nothing much)\b[^.!?]*[.!?]?/i;
const EXPLORING = /\b(you mentioned|you said|tell me more|more about|worr\w*|concern\w*|feel(?:s|ing)? about|how (?:do|are) you feeling|what (?:worries|scares|concerns|bothers)|sounds (?:like|hard|difficult|tough|stressful)|understandabl\w*|must be|frustrat\w*|afraid|scared|nervous|stress\w*|anxious|job|work\w*|shifts?|cope|coping|manag\w*|affect\w*)\b/i;
const STOP = new Set(['about', 'after', 'again', 'because', 'could', 'every', 'their', 'there', 'these', 'thing', 'think', 'which', 'while', 'would', 'really', 'little', 'pretty']);
const words = (text: string) => new Set(text.toLowerCase().match(/[a-z']{5,}/g)?.filter(word => !STOP.has(word)) ?? []);
const label = (topic: string) => RED_FLAGS[topic] ?? topic.replaceAll('_', ' ').replace(/^\w/, letter => letter.toUpperCase());

/** Asks about the cue: an exploring phrase, or a content word taken from the cue itself. */
function picksUp(question: string, quote: string) {
  if (EXPLORING.test(question)) return true;
  const cue = words(quote);
  return [...words(question)].some(word => cue.has(word));
}

export function analyzeCues({ history, facts, expected = [], asides = [], endedAt, delivered }: {
  history: CueTurn[]; facts?: Record<string, string> | null; expected?: string[]; asides?: string[];
  delivered?: readonly TranscriptRef[] | null;
  /** Sequence where the patient ended the consultation: later cues had no chance of a follow-up. */
  endedAt?: number | null;
}): CueAnalysis {
  const dialogue = history.filter(turn => turn.kind === 'dialogue' && (endedAt == null || turn.sequence <= endedAt));
  const turns = new Map(dialogue.map(turn => [turn.sequence, turn]));
  // Text encounters and older reviews have only the case turn order.
  const transcript = delivered ?? dialogue.flatMap(({ sequence, companion_line }): TranscriptRef[] => [
    { sequence, speaker: 'student' }, { sequence, speaker: 'patient' }, ...(companion_line ? [{ sequence, speaker: 'companion' as const }] : []),
  ]);
  const followingQuestion = new Map<string, PatientCue['followUp']>();
  let next: PatientCue['followUp'];
  for (let i = transcript.length - 1; i >= 0; i--) {
    const { sequence, speaker } = transcript[i];
    const turn = turns.get(sequence);
    if (!turn) continue;
    if (speaker === 'student') {
      const text = turn.student_text?.trim();
      if (text) next = { sequence, text };
    } else {
      followingQuestion.set(`${speaker}:${sequence}`, next);
    }
  }
  const recorded = new Set<string>();
  const revealedAt = new Map<string, number>();
  for (const turn of dialogue) {
    for (const fact of turn.facts_revealed ?? []) {
      recorded.add(fact);
      const speaker = fact === turn.companion_line?.fact_id ? 'companion' : 'patient';
      if (followingQuestion.has(`${speaker}:${turn.sequence}`) && !revealedAt.has(fact)) revealedAt.set(fact, turn.sequence);
    }
  }

  const patient: PatientCue[] = [];
  for (const turn of dialogue) {
    const add = (kind: PatientCueKind, speaker: string, quote: string, explored = false) => {
      const ref = `${kind === 'companion' ? 'companion' : 'patient'}:${turn.sequence}`;
      if (!followingQuestion.has(ref)) return;
      const followUp = followingQuestion.get(ref);
      patient.push({ id: `${turn.sequence}-${speaker}`, kind, sequence: turn.sequence, speaker, quote: quote.trim(), followUp,
        explored: explored || (!!followUp && picksUp(followUp.text, quote)) });
    };

    const reply = turn.reply.text;
    // A fact the companion said on this turn is their cue, not the patient's.
    const revealed = (turn.facts_revealed ?? []).filter(fact => fact !== turn.companion_line?.fact_id);
    const withheld = turn.withheld_facts ?? [];
    const aside = asides.find(text => text && reply.includes(text));
    const feeling = reply.match(FEELING)?.[0];
    // One patient cue per turn, the most telling first. Holding back is explored if the student later earned the fact.
    if (withheld.length) add('hesitation', 'Patient', reply, withheld.some(fact => (revealedAt.get(fact) ?? -1) > turn.sequence));
    else if (revealed.some(fact => WORRY_FACTS.has(fact))) add('worry', 'Patient', reply);
    else if (aside) add('aside', 'Patient', aside);
    else if (feeling) add('emotion', 'Patient', feeling);

    const guest = turn.companion_line;
    if (guest?.fact_id) add('companion', guest.name, guest.text);
  }

  const known = facts ?? {};
  const clinicalTopics = [...new Set([...expected, ...Object.keys(RED_FLAGS)])].filter(topic => topic in known);
  const outstanding = clinicalTopics.filter(topic => !recorded.has(topic) && (expected.includes(topic) || topic !== 'negatives'));
  const cue = (topic: string): ClinicalCue => ({ topic, label: label(topic), redFlag: topic in RED_FLAGS, sequence: revealedAt.get(topic) });
  return {
    patient,
    clinical: {
      caught: clinicalTopics.filter(topic => revealedAt.has(topic)).map(cue).sort((a, b) => a.sequence! - b.sequence!),
      missed: endedAt == null ? outstanding.filter(topic => expected.includes(topic)).map(cue) : [],
      unscreened: endedAt == null ? outstanding.filter(topic => !expected.includes(topic)).map(cue) : [],
      unconfirmed: clinicalTopics.filter(topic => recorded.has(topic) && !revealedAt.has(topic)).map(cue),
      unassessed: endedAt == null ? [] : outstanding.map(cue),
    },
  };
}
