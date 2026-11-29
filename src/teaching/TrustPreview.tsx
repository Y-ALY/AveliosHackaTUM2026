import matrix from '../../shared/personality-trust.json';

export type Archetype = 'impatient' | 'anxious' | 'stoic' | 'cooperative';
interface Sensitivity {
  trigger_id: string; trigger_label: string; trust_delta: number;
  patient_reaction_cue: string; recovery_action: string; recovery_delta: number;
}
interface ArchetypeInfo { label: string; summary: string; starting_trust: number; sensitivities: Sensitivity[] }

/** Personality-driven trust modifiers (shared/personality-trust.json). Trust only: never grading. */
export const ARCHETYPES = matrix.archetypes as Record<Archetype, ArchetypeInfo>;
export const archetypeFor = (presetId: string): Archetype => (matrix.presets as Record<string, Archetype>)[presetId] ?? 'cooperative';
const signed = (value: number) => (value > 0 ? `+${value}` : `−${Math.abs(value)}`);

/** The case builder's Trust Sensitivity Preview: what this personality reacts to, and where trust starts. */
export default function TrustPreview({ archetype, startingTrust, onStartingTrust }: {
  archetype: Archetype; startingTrust: number | null; onStartingTrust(value: number | null): void;
}) {
  const info = ARCHETYPES[archetype];
  const start = startingTrust ?? info.starting_trust;
  return <section className="teacher-wide teacher-trust-preview" aria-label="Trust sensitivity preview">
    <p className="teacher-trust-headline">
      <span className="teacher-trust-badge">{info.label}</span> Starts at {start} trust. {info.summary}
    </p>
    {info.sensitivities.length ? <ul>
      {info.sensitivities.map(item => <li key={item.trigger_id}>
        <strong>{signed(item.trust_delta)} trust</strong> if the student {item.trigger_label}.{' '}
        <span className="teacher-trust-recovery">Recovers {signed(item.recovery_delta)}: {item.recovery_action}</span>
      </li>)}
    </ul> : <p>Standard trust rules only: tolerant of longer explanations, and loses trust only for disrespect, blame or a rough exam.</p>}
    <label className="teacher-field teacher-trust-start">Starting trust
      <input type="number" min={0} max={100} step={1} value={start} onChange={event => {
        const value = event.target.valueAsNumber;
        onStartingTrust(Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : null);
      }} />
    </label>
    <p className="teacher-trust-note">Personality changes patient trust only. It never changes grade deductions or practice points.</p>
  </section>;
}
