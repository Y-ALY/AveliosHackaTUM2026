import { useState } from 'react';
import type { PatientVoice } from '../voice/types';
export default function InterviewControls({ voice }: { voice: PatientVoice }) {
  const [text, setText] = useState('');
  const active = voice.status === 'live';
  const waiting = voice.transcript.at(-1)?.speaker === 'student';
  const state = !active ? (voice.status === 'connecting' ? 'Connecting…' : 'Microphone inactive') : voice.patientSpeaking ? 'Patient speaking' : voice.studentSpeaking ? 'Student speaking' : 'Listening';
  return <footer className="interview-controls">
    <div className="mic-status" role="status"><span className={`mic-dot ${active ? 'active' : ''}`} /><div><strong>{state}</strong><small>{voice.mode === 'voice' ? 'Voice conversation' : 'Text conversation'}</small></div></div>
    <div className="mode-toggle" aria-label="Input mode">{(['voice', 'text'] as const).map(mode => <button key={mode} aria-pressed={voice.mode === mode} onClick={() => voice.setMode(mode)}>{mode === 'voice' ? 'Voice' : 'Text'}</button>)}</div>
    {voice.mode === 'text' ? <form className="text-entry" onSubmit={e => { e.preventDefault(); if (active && text.trim() && !waiting && !voice.patientSpeaking && !voice.studentSpeaking) { voice.sendText(text.trim()); setText(''); } }}><input aria-label="Your question to the patient" placeholder={waiting ? 'Waiting for the patient…' : 'Ask your patient a question…'} value={text} onChange={e => setText(e.target.value)} disabled={!active} /><button className="primary" disabled={!active || !text.trim() || waiting || voice.patientSpeaking || voice.studentSpeaking}>Send ↗</button></form> : <p className="controls-hint">Give the patient time to finish before your next question.</p>}
    {active && <button className="secondary" onClick={voice.disconnect}>End interview</button>}
  </footer>;
}
