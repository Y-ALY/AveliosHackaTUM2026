import { useEffect, useId, useState, type FormEvent } from 'react';

const route = '/api/notion';
const tabKey = 'cue.notion.session';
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
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [exported, setExported] = useState<{ text: string; url: string }>();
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
        setConnected(authorized);
        setError('');
        if (authorized) setMessage('');
        else if (res.status === 401) {
          remember('');
          setMessage('Notion is disconnected. Connect again to export.');
        }
      } catch {
        if (!controller.signal.aborted) setError('Could not check the Notion connection. Return to this tab to try again.');
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, []);

  function connect(event: FormEvent<HTMLFormElement>) {
    remember(crypto.randomUUID());
    (event.currentTarget.elements.namedItem('tab') as HTMLInputElement).value = tab;
    setExported(undefined);
    setError('');
    setMessage('Finish connecting in the Notion tab, then return here.');
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const sending = notes !== undefined;
      const response = await fetch(route + (sending ? '/export' : '/connection'), {
        method: sending ? 'POST' : 'DELETE',
        headers: { Authorization: 'Bearer ' + tab, 'Content-Type': 'application/json' },
        ...(sending ? { body: JSON.stringify({ notes }) } : {}),
      });
      if (response.status === 401 || (!sending && response.ok)) {
        remember('');
        setConnected(false);
        setExported(undefined);
        setMessage(response.status === 401 ? 'Your connection expired. Reconnect to export.' : 'Disconnected from Notion.');
      } else if (response.ok && sending) {
        const { url } = await response.json();
        setExported({ text: notes, url });
        setMessage('Private page created.');
      } else if (response.status === 413) {
        setError('These notes are too long to export. Shorten them and try again.');
      } else {
        setError((await response.json()).error || 'Notion is unavailable.');
      }
    } catch {
      setError(notes === undefined ? 'Could not confirm disconnection. Try again.' : 'Could not confirm the export. Check Notion before retrying.');
    } finally { setBusy(false); }
  }

  return <section className={notes === undefined ? 'connection-settings' : 'discussion-draft'} aria-labelledby={id}>
    <h3 id={id}>Notion</h3>
    <p>{connected ? 'Connected in this tab. ' : ''}{notes === undefined
      ? 'Export reviewed clinical notes from the Notes drawer.' : 'Export the clinical notes above to a new private page.'}</p>
    {!connected ? <form action={route + '/connect'} method="post" target="_blank" rel="noopener" onSubmit={connect}>
      <input type="hidden" name="tab" />
      <button type="submit" className="secondary">Connect Notion (opens new tab)</button>
    </form> : <button type="button" className="secondary" disabled={busy || (notes !== undefined && (!notes.trim() || exported?.text === notes))}
      onClick={submit}>{notes === undefined ? 'Disconnect Notion' : 'Export reviewed notes'}</button>}
    <small role="status">{message}</small>
    {exported && <a href={exported.url} target="_blank" rel="noopener noreferrer">Open exported page ↗</a>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
