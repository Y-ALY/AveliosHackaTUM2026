import type { CueAnalysis } from '../encounter/evaluation';
import './cueOutcomes.css';

export default function CueOutcomes({ cues }: { cues: CueAnalysis[] }) {
  return <div className="cue-outcomes">{(['clinical', 'patient'] as const).map(type => {
    const group = cues.filter(cue => cue.cue_type === type);
    return <div key={type}>
      <h4>{type === 'clinical' ? 'Clinical Cues' : 'Patient Cues'}</h4>
      {group.length ? <ul>{group.map(cue => <li key={cue.id}>
        <span className="cue-status" data-status={cue.status}>{cue.status === 'caught' ? 'Caught' : 'Missed'}</span>
        {' '}<q>{cue.quote}</q><p>{cue.explanation}</p>
      </li>)}</ul> : <p>No {type} cue was identified in the recorded conversation.</p>}
    </div>;
  })}</div>;
}
