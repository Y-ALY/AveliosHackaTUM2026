import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { isDeliveredLine } from '../debrief/transcriptEvidence';
import type { TranscriptLine } from '../voice/types';
import { providerLabels, useConnections } from './connections';
import { draftNotes, type NoteLine } from './draftNotes';
import './notes.css';

const speakers = { student: 'Student', patient: 'Patient', companion: 'Companion' };

export default function DiscussionDraft({ transcript, liveVoice, onAppend, onConnections }: {
  transcript: TranscriptLine[]; liveVoice: boolean; onAppend(text: string): void; onConnections(): void;
}) {
  const id = useId();
  const { connections, selectedId } = useConnections();
  const presentation = import.meta.env.VITE_PRESENTATION_MODE === 'openai';
  const connection = presentation ? undefined : connections.find(item => item.id === selectedId);
  const destination = connection
    ? `${connection.label} (${connection.provider === 'compatible' ? connection.baseUrl : providerLabels[connection.provider]} · ${connection.model})`
    : 'Local Ollama';
  const [draft, setDraft] = useState<{ text: string; evidence: { point: string; lines: NoteLine[] }[]; destination: string }>();
  const [pending, setPending] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const focusEditor = useRef(false);
  useEffect(() => () => { request.current?.abort(); }, []);
  useLayoutEffect(() => {
    if (!focusEditor.current) return;
    focusEditor.current = false;
    if (document.activeElement === document.body) editor.current?.focus();
  }, [draft]);

  async function generate(event: MouseEvent<HTMLButtonElement>) {
    if (request.current) return;
    const button = event.currentTarget;
    const lines = transcript.filter(line => isDeliveredLine(line, liveVoice)).map(({ speaker, text }) => ({ speaker, text }));
    if (!lines.length) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    setEmpty(false);
    try {
      const points = await draftNotes(connection, lines, controller.signal);
      if (controller.signal.aborted) return;
      if (!points.length) {
        setEmpty(true);
        return;
      }
      focusEditor.current = document.activeElement === button;
      setDraft({
        text: points.map(point => point.text).join('\n'),
        evidence: points.map(point => ({ point: point.text, lines: point.sources.map(number => lines[number - 1]) })),
        destination,
      });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'The draft could not be generated.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
      request.current = null;
    }
  }

  function closeDraft() {
    title.current?.focus();
    setDraft(undefined);
  }

  return <section className="discussion-draft" aria-labelledby={id}>
    <h3 id={id} ref={title} tabIndex={-1}>AI notes</h3>
    {draft ? <>
      <label htmlFor={id + '-draft'}>Review draft</label>
      <p>Drafted with {draft.destination}. Check each point against its transcript sources and correct any mistakes before adding it to your notes.</p>
      <textarea id={id + '-draft'} ref={editor} rows={5} value={draft.text}
        onChange={event => setDraft({ ...draft, text: event.target.value })} />
      <details>
        <summary>Transcript sources</summary>
        <ol>{draft.evidence.map(({ point, lines }, index) => <li key={index}>
          <strong>{point}</strong>
          {lines.map((line, i) => <p key={i}>{speakers[line.speaker]} · <q>{line.text}</q></p>)}
        </li>)}</ol>
      </details>
      <div className="discussion-actions">
        <button type="button" className="primary" disabled={!draft.text.trim()} onClick={() => {
          onAppend(draft.text.trim());
          closeDraft();
        }}>Add to notes</button>
        <button type="button" className="secondary" onClick={closeDraft}>Discard draft</button>
      </div>
    </> : <>
      <p>{connection ? 'Send this visit’s discussion to ' : 'Draft from this visit’s discussion with '}<strong>{destination}</strong>.</p>
      <div className="discussion-actions">
        <button type="button" className="secondary" onClick={generate}
          aria-disabled={pending || undefined} disabled={!transcript.some(line => isDeliveredLine(line, liveVoice))}>Draft from discussion</button>
        {!presentation && <button type="button" className="text-button" onClick={onConnections}>Change connection</button>}
      </div>
      {pending && <p role="status">Drafting notes…</p>}
      {empty && <p role="status">The discussion has no details to document yet.</p>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
