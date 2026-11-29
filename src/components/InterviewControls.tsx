import { useEffect, useId, useRef, useState } from 'react';
import type { PatientVoice } from '../voice/types';

export default function InterviewControls({ voice, visible = true, messageLabel }: { voice: PatientVoice; visible?: boolean; messageLabel?: string }) {
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState('');
  const hintId = useId();
  const questionId = useId();
  const talkButton = useRef<HTMLButtonElement>(null);
  const active = voice.status === 'live' && !voice.withdrawal;
  const waiting = voice.waitingForReply ?? voice.transcript.at(-1)?.speaker === 'student';
  const entry = messageLabel ? 'message' : 'question';
  const sendLabel = `Send ${entry}`;
  const blockedReason = !active
    ? voice.status === 'connecting' ? `Connecting… You can write your ${entry} now.` : `Start the interview to send. You can write your ${entry} now.`
    : voice.patientSpeaking && !voice.retryMicrophone ? `Patient speaking. You can write your next ${entry} now.`
      : voice.studentSpeaking ? 'Student speaking. Your draft will stay here.'
        : waiting ? 'Waiting for the patient to reply. Your draft will stay here.' : '';
  const canSend = !blockedReason && Boolean(text.trim());
  const pttAvailable = Boolean(voice.setPushToTalk && voice.holdToTalk);
  const pttActive = visible && active && voice.mode === 'voice' && Boolean(voice.pushToTalk);
  const hold = voice.holdToTalk;
  useEffect(() => {
    if (!pttActive || !hold) return;
    let spaceHeld = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target !== document.body && e.target !== talkButton.current)) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      if (!e.repeat) { spaceHeld = true; hold(true); }
    };
    const release = () => { spaceHeld = false; hold(false); };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !spaceHeld) return;
      e.preventDefault();
      release();
    };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', release);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', release); release(); };
  }, [pttActive, hold]);
  const patientLine = voice.transcript.filter(line => line.speaker === 'patient').at(-1);
  const orbState = voice.status === 'error' || voice.error || voice.microphoneError || voice.audioError ? 'error'
    : voice.mode !== 'voice' || !active ? 'idle'
      : voice.patientSpeaking ? 'speaking'
        : patientLine?.delivery === 'interrupted' ? 'interrupted'
          : voice.microphoneReady !== false ? 'listening' : 'idle';
  const state = !active ? (voice.status === 'connecting' ? 'Connecting…' : 'Microphone inactive') : voice.patientSpeaking ? 'Patient speaking' : voice.studentSpeaking ? 'Student speaking' : orbState === 'interrupted' ? 'Patient interrupted' : waiting ? 'Preparing reply' : voice.mode === 'voice' ? (voice.microphoneReady === false ? 'Connecting microphone…' : voice.pushToTalk ? 'Microphone ready' : 'Listening') : `Ready for your ${entry}`;
  if (voice.withdrawal) return <p role="status">The patient has ended the consultation.</p>;
  return <footer className="interview-controls">
    <div className="mic-status" role="status"><span className={`mic-dot ${active ? 'active' : ''}`} /><div><strong>{state}</strong><small>{voice.mode === 'voice' ? (voice.pushToTalk ? 'Push to talk' : 'Voice input') : 'Keyboard input'}</small></div></div>
    <div className="mode-toggle" aria-label="Input mode">{(['text', 'voice'] as const).map(mode =>
      <button type="button" key={mode} disabled={mode === 'voice' && voice.caseText} aria-label={mode === 'voice' ? 'Voice' : 'Text'} title={mode === 'voice' ? 'Voice input' : 'Text input'}
        data-state={mode === 'voice' ? orbState : undefined} aria-pressed={voice.mode === mode} onClick={() => voice.setMode(mode)}>
        <svg className="scene-control-icon" viewBox="0 0 24 24" aria-hidden="true">{mode === 'voice'
          ? orbState === 'speaking' ? <path d="M3 12h3l2-5 4 10 4-10 2 5h3" />
            : orbState === 'error' ? <><path d="M12 3 2 21h20L12 3zM12 9v4m0 4h.01" /></>
              : orbState === 'interrupted' ? <path d="M3 3l18 18M9 5a3 3 0 0 1 6 0v6M5 10v2a7 7 0 0 0 12 5M12 19v3m-4 0h8" />
                : <><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></>
          : <><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M5 9h2m2 0h2m2 0h2m2 0h2M5 12h2m2 0h2m2 0h2m2 0h2M8 15h8" /></>}</svg>
        <span>{mode === 'voice' ? 'Voice' : 'Text'}</span>
      </button>)}</div>
    {active && voice.switchToCaseText && <button type="button" className="secondary" onClick={voice.switchToCaseText}>Continue in Case text</button>}
    {active && voice.caseText && <p role="status">Case text · offline</p>}
    {voice.mode === 'text' ? <div className="text-composer">
      <form className="text-entry" onSubmit={e => {
        e.preventDefault();
        if (!canSend) return;
        try {
          voice.sendText(text.trim());
          setText('');
          setSendError('');
        } catch (error) {
          setSendError(error instanceof Error ? error.message : `Could not send. Your ${entry} is still here; try again.`);
        }
      }}>
        <label htmlFor={questionId}>{messageLabel ?? 'Your question to the patient'}</label>
        <input id={questionId} aria-describedby={hintId} value={text}
          onChange={e => { setText(e.target.value); setSendError(''); }}
          onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }} />
        <button type="submit" className="primary" disabled={!canSend}>{sendLabel}</button>
      </form>
      <p id={hintId} className="composer-hint" role="status">{sendError || blockedReason || `Press Enter or select ${sendLabel}.`}</p>
    </div> : pttActive ? <div className="ptt-row">
      <button ref={talkButton} type="button" className={`ptt-button ${voice.studentSpeaking ? 'held' : ''}`} aria-pressed={voice.studentSpeaking} disabled={!voice.microphoneReady}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); hold?.(true); }}
        onPointerUp={() => hold?.(false)} onPointerCancel={() => hold?.(false)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) hold?.(true); } }}
        onKeyUp={e => { if (e.key === 'Enter') hold?.(false); }} onBlur={() => hold?.(false)}>
        {voice.studentSpeaking ? '● Talking… release to send' : 'Hold to talk'}
      </button>
      <p className="controls-hint">Or hold <kbd>Space</kbd>. Pressing while the patient speaks interrupts them.</p>
    </div> : <p className="controls-hint">Speak when you’re ready. You can interrupt a reply.</p>}
    {pttAvailable && voice.mode === 'voice' && <label className="ptt-toggle"><input type="checkbox" checked={Boolean(voice.pushToTalk)} onChange={e => voice.setPushToTalk?.(e.target.checked)} /> Push to talk</label>}
    {active && <button type="button" className="secondary end-interview" aria-label="End interview" title="End interview" onClick={voice.disconnect}>
      <svg className="scene-control-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10c4-4 14-4 18 0l1 3c0 1-1 2-2 2l-4-1v-3c-2-1-6-1-8 0v3l-4 1c-1 0-2-1-2-2z" /></svg>
      <span>End interview</span>
    </button>}
  </footer>;
}
