import type { ReactNode } from 'react';
import type { PatientModelHit } from '../components/PatientModel';
import type { EncounterTurn, ExamOption, ExamRegion } from '../encounter/api';

const movements = [
  { nodes: /(?:Hand|Forearm)$/, maneuver: 'wrist_extension', label: 'Extend the wrist here' },
  { nodes: /(?:Shin|Foot)$/, maneuver: 'ankle_inversion', label: 'Invert the ankle here' },
  { nodes: /(?:UpperArm|Sleeve|Shoulder)$/, maneuver: 'overhead_raise', label: 'Raise the arm overhead here' },
];

interface ExamPopoverProps {
  region: ExamRegion;
  options: ExamOption[];
  children?: ReactNode;
  hit: PatientModelHit | null;
  disabled: boolean;
  result?: EncounterTurn;
  onOption(id: string): void;
  onPointExam(hit: PatientModelHit, maneuver?: string): void;
  onClose(): void;
}

export default function ExamPopover({ region, options, hit, disabled, result, children, onOption, onPointExam, onClose }: ExamPopoverProps) {
  const movement = hit && movements.find(item => item.nodes.test(hit.node));
  return <section className="exam-popover" aria-label={`${region} examination`}>
    <header>
      <h2>{region[0].toUpperCase() + region.slice(1)}</h2>
      <button type="button" className="exam-close" aria-label="Close exam actions" onClick={onClose}>×</button>
    </header>
    <div className="regional-actions" role="group" aria-label={`${region} exam actions`}>
      {hit && <button type="button" disabled={disabled} onClick={() => onPointExam(hit)}>Palpate here</button>}
      {hit && movement && <button type="button" disabled={disabled}
        onClick={() => onPointExam(hit, movement.maneuver)}>{movement.label}</button>}
      {options.map(option => <button key={option.id} type="button" disabled={disabled}
        onClick={() => onOption(option.id)}>{option.label}</button>)}
    </div>
    {children ?? (!options.length && <p role="status">No regional exams available.</p>)}
    {result && <p className="exam-result" aria-live="polite">{result.finding}
      {result.reply.pain_score != null && <span className="t-label">Pain {result.reply.pain_score}/10</span>}
    </p>}
  </section>;
}
