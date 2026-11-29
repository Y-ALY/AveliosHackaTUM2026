import { useLayoutEffect } from 'react';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { visibleText } from '../voice/visibleText';
import type { Persona } from '../personas';
import type { PatientAsset } from '../patientAssets';
import PatientPortrait from '../components/PatientPortrait';
import { patientExpression, pendingQuestion } from '../encounter/patientExpression';
import InterviewControls from '../components/InterviewControls';
import LatencyBadge from '../components/LatencyBadge';
import AvatarStatus from '../components/AvatarStatus';
import type { AvatarSession } from '../avatar/useAvatarSession';
import './talk.css';

interface InterviewScreenProps {
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  active: boolean;
  settingsOpen: boolean;
  quoted: string;
  notesSaved?: boolean;
  modelStatus?: string;
  avatar?: AvatarSession;
  onQuote(line: TranscriptLine): void;
  onNew(): void;
  onRetry(): void;
}

export default function InterviewScreen({
  voice, persona, asset, active, settingsOpen, quoted, notesSaved = true, modelStatus, avatar, onQuote, onNew, onRetry,
}: InterviewScreenProps) {
  const live = voice.status === 'live';
  const line = voice.transcript.filter(item => item.speaker === 'patient').at(-1);
  // The companion's latest line, when they spoke after the patient's latest line.
  const lastIndex = voice.transcript.map(item => item.speaker).lastIndexOf('patient');
  const companion = voice.transcript.slice(lastIndex + 1).filter(item => item.speaker === 'companion').at(-1);
  useLayoutEffect(() => {
    if (active && live && line?.caseSequence) voice.acknowledgeReply?.(line.caseSequence);
  }, [active, live, line, voice.acknowledgeReply]);

  return <section className="talk-scene" aria-label="Interview with your patient">
    {active && <PatientPortrait asset={asset} name={persona.name} connected={live} speaking={voice.patientSpeaking}
      expression={live ? voice.activeReply?.affect ?? patientExpression(voice.log, undefined, pendingQuestion(voice)) : 'neutral'}
      listening={voice.mode === 'voice' && (voice.microphoneReady ?? true)} avatar={avatar} />}
    <div className="scene-dialogue">
      <div className="scene-corner">{avatar && <AvatarStatus session={avatar} />}<LatencyBadge latencies={voice.latencies} live={Boolean(voice.retryMicrophone)} /></div>
      <div className="scene-card">
        <div className="scene-nametag"><h1>{persona.name}</h1><span>{voice.withdrawal ? 'Consultation ended' : voice.patientSpeaking ? 'Responding' : voice.waitingForReply ? 'Thinking' : 'Listening'}</span></div>
        {modelStatus && <small className="t-label" role="status">{modelStatus}</small>}
        {(voice.error || voice.status === 'error') && <div className="error-banner" role="alert">
          <span>{voice.error || 'The connection was interrupted.'}</span>
          {!live && <button type="button" onClick={onRetry} disabled={voice.status === 'connecting'}>Retry connection</button>}
        </div>}
        <div className="scene-turn">
          {live ? <div className="scene-line" aria-live="polite" aria-busy={Boolean(line && !line.final)}>
            {visibleText(line) ? <button type="button" className="transcript-line patient current-utterance" title="Add this quote to clinical notes"
              onClick={() => onQuote(line!)}>{visibleText(line)}</button> : <p>Waiting for {persona.name.split(' ')[0]}…</p>}
            {companion && visibleText(companion) && <button type="button" className="transcript-line companion current-companion" title="Add this quote to clinical notes"
              onClick={() => onQuote(companion)}><strong>{companion.name}:</strong> {visibleText(companion)}</button>}
          </div> : voice.status === 'idle' && <button type="button" className="primary" onClick={onNew}>Start new consultation</button>}
          <InterviewControls voice={voice} visible={active && !settingsOpen} />
          {voice.withdrawal && live && <button type="button" className="secondary" onClick={() => { voice.disconnect(); onNew(); }}>New consultation</button>}
        </div>
        {quoted && quoted === line?.id && <small className="scene-quote-status" role="status">{notesSaved ? 'Added to notes' : 'Added to notes · not saved on this device'}</small>}
      </div>
    </div>
  </section>;
}
