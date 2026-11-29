import type { PersonalitySummary } from '../encounter/api';
import type { PersonalityEvent } from '../../shared/trust.js';
import { ARCHETYPES } from '../teaching/TrustPreview';

interface Turn { sequence: number; student_text?: string; personality_event?: PersonalityEvent | null }
interface TrustEvent { speaker: string; trustBefore?: number; trustAfter?: number }

const signed = (value: number) => (value > 0 ? `+${value}` : `−${Math.abs(value)}`);

/**
 * Patient trust & rapport: which personality this patient had, so students see why some habits cost trust here.
 * Personality changes trust only; it never touches the grade.
 */
export default function TrustCard({ personality, history, log }: {
  personality: PersonalitySummary; history: readonly Turn[]; log: readonly TrustEvent[];
}) {
  const info = ARCHETYPES[personality.archetype];
  const scored = log.filter(event => typeof event.trustAfter === 'number');
  const end = scored.at(-1)?.trustAfter;
  const moments = history.flatMap(turn => turn.personality_event ? [{ turn, event: turn.personality_event }] : []);
  return <section className="debrief-brief debrief-trust" aria-labelledby="debrief-trust-title">
    <h2 id="debrief-trust-title">Patient trust &amp; rapport</h2>
    <p className="debrief-persona"><span className="debrief-persona-badge">Persona: {personality.label}</span> {info?.summary}</p>
    <p><strong>Trust</strong> started at {personality.starting_trust}{end !== undefined && <> and ended at {end}</>} out of 100.</p>
    {moments.length ? <ul className="debrief-trust-moments">
      {moments.map(({ turn, event }) => <li key={turn.sequence} data-kind={event.kind}>
        <strong>{signed(event.trust_delta)} trust</strong> {event.kind === 'recovery' ? `Won back: ${event.reason}` : event.reason}
      </li>)}
    </ul> : info?.sensitivities.length
      ? <p>None of this patient’s sensitivities came up.</p>
      : <p>This patient follows the standard trust rules only.</p>}
    <p className="debrief-note">Personality changes the patient’s trust only. It never changes your grade or practice points.</p>
  </section>;
}
