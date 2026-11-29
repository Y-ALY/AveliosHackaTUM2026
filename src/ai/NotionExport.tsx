import { useEffect, useId, useState, type FormEvent } from 'react';

const route = '/api/notion';
const tabKey = 'cue.notion.session';
const connectionLabels = {
  disconnected: 'Not connected.',
  checking: 'Checking Notion connection…',
  unavailable: 'Could not check the Notion connection.',
  pending: 'Waiting for Notion approval. Finish connecting in the Notion tab, then return here.',
  connected: 'Connected in this tab.',
};
let tab = '';
try { tab = sessionStorage.getItem(tabKey) ?? ''; } catch { /* This connection can still last until reload. */ }

function remember(value: string) {
  tab = value;
  try {
    if (value) sessionStorage.setItem(tabKey, value);
    else sessionStorage.removeItem(tabKey);
  } catch { /* Keep using the in-memory session. */ }
}

export default function NotionExport({ notes }: { notes?: string }) {
  const id = useId();
  const [connection, setConnection] = useState<keyof typeof connectionLabels>(tab ? 'checking' : 'disconnected');
  const [check, setCheck] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [exported, setExported] = useState<{ text: string; url: string }>();
  const [mailPulse, setMailPulse] = useState(0);
  useEffect(() => {
    if (!mailPulse) return;
    const timer = window.setTimeout(() => setMailPulse(0), 1800);
    return () => window.clearTimeout(timer);
  }, [mailPulse]);

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      const session = tab;
      if (!session) return;
      try {
        const res = await fetch(route + '/status', { headers: { Authorization: 'Bearer ' + session }, signal: controller.signal });
        if (res.status !== 401 && !res.ok) throw new Error();
        const authorized = res.ok && (await res.json()).connected;
        if (session !== tab || controller.signal.aborted) return;
        setError('');
        if (res.status === 401) {
          remember('');
          setConnection('disconnected');
          setMessage('Notion is disconnected. Connect again to export.');
        } else {
          setConnection(authorized ? 'connected' : 'pending');
        }
      } catch {
        if (!controller.signal.aborted && session === tab) {
          setConnection('unavailable');
          setMessage('');
        }
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, [check]);

  function connect(event: FormEvent<HTMLFormElement>) {
    remember(crypto.randomUUID());
    (event.currentTarget.elements.namedItem('tab') as HTMLInputElement).value = tab;
    setExported(undefined);
    setError('');
    setConnection('pending');
    setMessage('');
  }

  async function submit(reviewedNotes?: string) {
    if (busy) return;
    const sending = reviewedNotes !== undefined;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(route + (sending ? '/export' : '/connection'), {
        method: sending ? 'POST' : 'DELETE',
        headers: { Authorization: 'Bearer ' + tab, 'Content-Type': 'application/json' },
        ...(sending ? { body: JSON.stringify({ notes: reviewedNotes }) } : {}),
      });
      if (response.status === 401 || (!sending && response.ok)) {
        remember('');
        setConnection('disconnected');
        setExported(undefined);
        setMessage(sending ? 'Your connection expired. Reconnect to export.' : 'Disconnected from Notion.');
      } else if (response.ok && sending) {
        const { url } = await response.json();
        setExported({ text: reviewedNotes, url });
        setMessage('Private page created.');
      } else if (response.status === 413) {
        setError('These notes are too long to export. Shorten them and try again.');
      } else {
        setError((await response.json()).error || 'Notion is unavailable.');
      }
    } catch {
      setError(sending ? 'Could not confirm the export. Check Notion before retrying.' : 'Could not confirm disconnection. Try again.');
    } finally { setBusy(false); }
  }

  return <section className={notes === undefined ? 'connection-settings' : 'discussion-draft'} aria-labelledby={id}>
    <div className="notion-heading">
      <h3 id={id}>Notion</h3>
      {notes === undefined && <>
        <span className="notion-mail-feedback" aria-live="polite" aria-atomic="true">
          {mailPulse > 0 && <span key={mailPulse}>+1</span>}
        </span>
        <button className="secondary notion-mail" type="button" aria-label="Preview mail notification" title="Preview mail notification"
          onClick={() => setMailPulse(value => value + 1)}>
          <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 7 5a2 2 0 0 0 2 0l7-5" />
          </svg>
        </button>
      </>}
    </div>
    <p>{notes === undefined
      ? 'Export reviewed clinical notes from the Notes drawer.' : 'Export the clinical notes above to a new private page.'}</p>
    <small role="status">{message || connectionLabels[connection]}</small>
    {/* Keep the form mounted while the browser submits it to the consent tab. */}
    <form hidden={connection !== 'disconnected'} action={route + '/connect'} method="post" target="_blank" rel="noopener" onSubmit={connect}>
      <input type="hidden" name="tab" />
      <button type="submit" className="secondary">Connect Notion (opens new tab)</button>
    </form>
    {(connection === 'pending' || connection === 'unavailable') && <button type="button" className="secondary" disabled={busy}
      onClick={() => setCheck(value => value + 1)}>Check connection</button>}
    {connection === 'pending' && <button type="button" className="text-button" disabled={busy} onClick={() => submit()}>Cancel connection</button>}
    {connection === 'connected' && <button type="button" className="secondary" disabled={busy || (notes !== undefined && (!notes.trim() || exported?.text === notes))}
      onClick={() => submit(notes)}>{notes === undefined ? 'Disconnect Notion' : 'Export reviewed notes'}</button>}
    {exported && <a href={exported.url} target="_blank" rel="noopener noreferrer">Open exported page ↗</a>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
