import { useRef, useState } from 'react';
import type { Persona } from '../personas';
import './patient-picker.css';

export interface PatientCard { persona: Persona; accompanied: boolean }

export default function PatientPicker({ patients, busy, onSelect }: {
  patients: readonly PatientCard[];
  busy: boolean;
  onSelect(id: string): void;
}) {
  const track = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
  function move(step: number, focus = false) {
    const list = track.current;
    if (!list || busy) return;
    const next = (index + step + patients.length) % patients.length;
    if (focus) list.children[next].querySelector('button')?.focus({ preventScroll: true });
    list.scrollTo({ left: next * list.clientWidth });
  }

  return <section className="patient-picker" aria-label="Choose a patient" aria-roledescription="carousel">
    <ul className="entry-patients" aria-label="Patients" role="list" ref={track}
      onScroll={({ currentTarget: list }) => setIndex(Math.round(list.scrollLeft / list.clientWidth))}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        move(event.key === 'ArrowRight' ? 1 : -1, true);
      }}>
      {patients.map(({ persona: patient, accompanied }) => <li key={patient.id}>
        <button type="button" className="entry-patient" disabled={busy} onClick={() => onSelect(patient.id)}>
          <strong>{patient.name}</strong>
          {patient.detail && <span className="entry-patient-detail">{patient.detail}</span>}
          {accompanied && <span className="entry-patient-guest">May come with someone</span>}
        </button>
      </li>)}
    </ul>
    {patients.length > 1 && <div className="patient-picker-controls">
      <button type="button" className="secondary" aria-label="Previous patient" disabled={busy} onClick={() => move(-1)}>←</button>
      <span aria-live="polite">Patient {index + 1} of {patients.length}</span>
      <button type="button" className="secondary" aria-label="Next patient" disabled={busy} onClick={() => move(1)}>→</button>
    </div>}
  </section>;
}
