import { useId, useState } from 'react';
import type { PatientVoice } from '../voice/types';
export default function InterviewControls({ voice }: { voice: PatientVoice }) {
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState('');
  const hintId = useId();
  const active = voice.status === 'live';
  const waiting = voice.transcript.at(-1)?.speaker === 'student';
  const blockedReason = !active
    ? voice.status === 'connecting' ? 'Connecting… You can write your question now.' : 'Start the interview to send. You can write your question now.'
    : voice.patientSpeaking ? 'Patient speaking. You can write your next question now.'
      : voice.studentSpeaking ? 'Student speaking. Your draft will stay here.'
        : waiting ? 'Waiting for the patient to reply. Your draft will stay here.' : '';
  const canSend = !blockedReason && Boolean(text.trim());
  const state = !active ? (voice.status === 'connecting' ? 'Connecting…' : 'Microphone inactive') : voice.patientSpeaking ? 'Patient speaking' : voice.studentSpeaking ? 'Student speaking' : 'Listening';
  return <footer className="interview-controls">
    <div className="mic-status" role="status"><span className={`mic-dot ${active ? 'active' : ''}`} /><div><strong>{state}</strong><small>{voice.mode === 'voice' ? 'Voice conversation' : 'Text conversation'}</small></div></div>
    <div className="mode-toggle" aria-label="Input mode">{(['voice', 'text'] as const).map(mode => <button key={mode} aria-pressed={voice.mode === mode} onClick={() => voice.setMode(mode)}>{mode === 'voice' ? 'Voice' : 'Text'}</button>)}</div>
    {voice.mode === 'text' ? <div className="text-composer">
      <form className="text-entry" onSubmit={e => {
        e.preventDefault();
        if (!canSend) return;
        try {
          voice.sendText(text.trim());
          setText('');
          setSendError('');
        } catch (error) {
          setSendError(error instanceof Error ? error.message : 'Could not send. Your question is still here; try again.');
        }
      }}>
        <input aria-label="Your question to the patient" aria-describedby={hintId} placeholder="Type your question…" value={text}
          onChange={e => { setText(e.target.value); setSendError(''); }}
          onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }} />
        <button type="submit" className="primary" disabled={!canSend}>Send ↗</button>
      </form>
      <p id={hintId} className="composer-hint" role="status">{sendError || blockedReason || 'Press Enter or click Send.'}</p>
    </div> : <p className="controls-hint">Give the patient time to finish before your next question.</p>}
    {active && <button className="secondary" onClick={voice.disconnect}>End interview</button>}
  </footer>;
}
