import type { ReactNode } from 'react';
import type { EncounterTurn, ExamOption, ExamRegion } from '../encounter/api';

interface ExamPopoverProps {
  region: ExamRegion;
  /** The clicked spot, e.g. "Right wrist". Without one, the popover lists the area's exam options. */
  spot?: string;
  options: ExamOption[];
  onSpeak?(text: string, movementId?: string): void;
  movementId?: string;
  children?: ReactNode;
  movement?: { label: string };
  disabled: boolean;
  /** Choosing a spot and asking about it, which may continue while the patient speaks. */
  selectDisabled?: boolean;
  result?: EncounterTurn;
  onOption(id: string): void;
  onPointExam?(movement: boolean, pressure?: 'light' | 'firm'): void;
  onAskSpot?(): void;
  /** Calibrated spots in this area, so a spot can be chosen without clicking the 3D body. */
  spots?: { id: string; label: string }[];
  spotId?: string;
  onSpot?(id: string): void;
  onClose(): void;
}

export default function ExamPopover({ region, spot, options, onSpeak, movementId, movement, disabled, selectDisabled = disabled, result, children, onOption, onPointExam, onAskSpot, spots = [], spotId = '', onSpot, onClose }: ExamPopoverProps) {
  const title = spot ?? region[0].toUpperCase() + region.slice(1);
  const area = title.toLowerCase();
  return <section className="exam-popover" aria-label={`${title} examination`}>
    <header>
      <h2>{title}</h2>
      <button type="button" className="exam-close" aria-label="Close exam actions" onClick={onClose}>×</button>
    </header>
    {spots.length > 0 && onSpot && <label className="exam-spot">Spot
      <select value={spotId} disabled={selectDisabled} onChange={event => onSpot(event.target.value)}>
        <option value="">{spot && !spotId ? spot : 'Choose a spot'}</option>
        {spots.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>}
    {onSpeak && <>
      <p>Speak or type in your own words, or choose what to say.</p>
      <div className="regional-actions" role="group" aria-label="Bedside communication">
        <button type="button" disabled={disabled} onClick={() => onSpeak(`May I examine your ${area}?`)}>Ask permission to examine</button>
        <button type="button" disabled={disabled} onClick={() => onSpeak(`I'll look at your ${area} first to check for swelling.`)}>Explain the exam step</button>
        <button type="button" disabled={disabled} onClick={() => onSpeak(movementId
          ? 'Did that movement bring on your usual pain?' : 'Does moving bring on your usual pain?', movementId)}>Ask if movement reproduces pain</button>
      </div>
    </>}
    <div className="regional-actions" role="group" aria-label={`${title} exam actions`}>
      {spot && onPointExam && <button type="button" disabled={disabled} onClick={() => onPointExam(false, 'light')}>Light touch here</button>}
      {spot && onPointExam && <button type="button" disabled={disabled} onClick={() => onPointExam(false)}>Palpate here</button>}
      {spot && onPointExam && movement && <button type="button" disabled={disabled}
        onClick={() => onPointExam(true)}>{movement.label}</button>}
      {spot && onAskSpot && <button type="button" disabled={selectDisabled} onClick={onAskSpot}>Ask about this spot</button>}
      {options.map(option => <button key={option.id} type="button" disabled={disabled}
        onClick={() => onOption(option.id)}>{option.label}</button>)}
    </div>
    {children ?? (!options.length && !spot && <p role="status">No regional exams available.</p>)}
    {result && <p className="exam-result" aria-live="polite">{result.finding}
      {result.reply.pain_score != null && <span className="t-label">Pain {result.reply.pain_score}/10</span>}
    </p>}
  </section>;
}
