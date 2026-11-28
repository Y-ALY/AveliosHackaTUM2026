import { useRef, useState } from 'react';
import type { PatientAsset } from '../patientAssets';
import type { Persona } from '../personas';
import type { PatientVoice } from '../voice/types';
import type { SpokenExamReply } from '../../shared/patient-voice.js';
import InterviewControls from '../components/InterviewControls';
import PatientModel, { type PatientModelHit } from '../components/PatientModel';

interface ExamScreenProps {
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  active: boolean;
  mock: boolean;
  onBack: () => void;
}

export default function ExamScreen({ voice, persona, asset, active, mock, onBack }: ExamScreenProps) {
  const pending = useRef(false);
  const [feedback, setFeedback] = useState('');
  const [examining, setExamining] = useState(false);
  const sessionId = voice.status === 'live' ? voice.patientSessionId : undefined;

  const palpate = async (hit: PatientModelHit) => {
    if (!sessionId || pending.current) return;
    pending.current = true;
    setExamining(true);
    setFeedback('');
    try {
      const response = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/exams`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'palpation', asset: { id: asset.id, version: asset.version }, ...hit }),
      });
      if (!response.ok) throw new Error(`Exam failed (${response.status})`);
      const turn: { reply: SpokenExamReply } = await response.json();
      setFeedback(turn.reply.text);
      voice.sendExamReaction(sessionId, turn.reply);
    } catch {
      setFeedback('The exam could not be recorded. Try selecting the area again.');
    } finally {
      pending.current = false;
      setExamining(false);
    }
  };

  return (
    <section aria-labelledby="exam-heading">
      <div className="station-heading">
        <div>
          <h1 id="exam-heading">Physical examination</h1>
          <p>{persona.name} · {persona.detail}</p>
        </div>
        <button className="secondary" type="button" onClick={onBack}>Back to interview</button>
      </div>
      <div className="exam-model-panel">
        {active && <PatientModel asset={asset} view="body" name={persona.name} onHit={sessionId ? palpate : undefined} />}
      </div>
      <p className="exam-help">Drag to rotate. Scroll or pinch to zoom. {sessionId
        ? 'Select a body area to palpate.'
        : mock ? 'This preview lets you inspect the model.' : 'Start the interview to record exam findings.'}</p>
      <p className="exam-feedback" role="status" aria-live="polite">{examining ? 'Recording exam…' : feedback}</p>
      {voice.status === 'live' && <InterviewControls voice={voice} />}
    </section>
  );
}
