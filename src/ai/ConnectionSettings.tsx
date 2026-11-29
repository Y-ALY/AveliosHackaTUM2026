import { useId, useRef, useState } from 'react';
import { normalizeBaseUrl } from '../../shared/ai-endpoint.js';
import { providerLabels, useConnections, type ProviderId, type ToolConnection } from './connections';
import './connection-settings.css';

const blank: ToolConnection = { id: '', label: '', provider: 'openai', model: '', apiKey: '' };

export default function ConnectionSettings() {
  const { connections, selectedId, storageAvailable, selectConnection, saveConnection, removeConnection } = useConnections();
  const [draft, setDraft] = useState<ToolConnection | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const previous = draft?.id ? connections.find(profile => profile.id === draft.id) : undefined;
  const keepKey = previous?.apiKey && previous.provider === draft?.provider
    && previous.baseUrl === (draft.provider === 'compatible' ? normalizeBaseUrl(draft.baseUrl ?? '') : undefined);

  function close(message: string) {
    setDraft(null);
    setError('');
    setStatus(message);
    title.current?.focus();
  }

  return <section className="connection-settings" aria-labelledby={id}>
    <h3 id={id} ref={title} tabIndex={-1}>AI connections</h3>
    <p>Built-in Ollama needs no API key. Drafting notes with a saved connection sends this visit’s discussion to its provider. API keys are stored unencrypted in this browser and sent with those requests.</p>
    {!storageAvailable && <p className="connection-warning" role="alert">Browser storage unavailable. Changes apply in this tab until reload. Previously saved profiles may return.</p>}
    {draft ? <form aria-labelledby={id + '-form'} onChange={() => setError('')} onSubmit={event => {
      event.preventDefault();
      const problem = saveConnection(draft);
      if (problem) setError(problem);
      else close('Connection saved.');
    }}>
      <h4 id={id + '-form'}>{draft.id ? 'Edit connection' : 'Add connection'}</h4>
      <label htmlFor={id + '-label'}>Profile name</label>
      <input id={id + '-label'} autoFocus required value={draft.label} onChange={e => setDraft({ ...draft, label: e.target.value })} />
      <label htmlFor={id + '-provider'}>Provider</label>
      <select id={id + '-provider'} value={draft.provider} onChange={e => setDraft({ ...draft, provider: e.target.value as ProviderId, baseUrl: '', apiKey: '' })}>
        {Object.entries(providerLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {draft.provider === 'compatible' && <>
        <label htmlFor={id + '-endpoint'}>Base URL</label>
        <input id={id + '-endpoint'} type="url" required autoCapitalize="none" spellCheck={false} aria-describedby={id + '-url-hint'}
          value={draft.baseUrl ?? ''} onChange={e => {
            const baseUrl = e.target.value;
            const normalized = normalizeBaseUrl(baseUrl);
            const sameEndpoint = normalized !== undefined && normalized === normalizeBaseUrl(draft.baseUrl ?? '');
            setDraft({ ...draft, baseUrl, apiKey: sameEndpoint ? draft.apiKey : '' });
          }} />
        <small id={id + '-url-hint'}>Use HTTPS, or HTTP on loopback. Omit credentials, query and fragment.</small>
      </>}
      <label htmlFor={id + '-model'}>Model ID</label>
      <input id={id + '-model'} required autoCapitalize="none" spellCheck={false} value={draft.model} onChange={e => setDraft({ ...draft, model: e.target.value })} />
      <label htmlFor={id + '-key'}>API key</label>
      <input id={id + '-key'} type="password" autoComplete="new-password" autoCapitalize="none" spellCheck={false}
        required={!keepKey && draft.provider !== 'compatible'} aria-describedby={id + '-key-hint'}
        value={draft.apiKey} onChange={e => setDraft({ ...draft, apiKey: e.target.value })} />
      <small id={id + '-key-hint'}>{keepKey ? 'Leave blank to keep the saved key.' : draft.provider === 'compatible'
        ? 'Optional if this endpoint accepts requests without a key.' : 'Enter a key for this provider.'}</small>
      {error && <p className="connection-warning" role="alert" tabIndex={-1} ref={node => node?.focus()}>{error}</p>}
      <div className="connection-actions">
        <button className="primary" type="submit">Save connection</button>
        <button className="secondary" type="button" onClick={() => close('')}>Cancel</button>
        {previous && <button className="text-button connection-remove" type="button" onClick={() => {
          if (window.confirm(`Remove “${previous.label}” and its saved key from this browser?`)) {
            removeConnection(previous.id);
            close('Connection removed.');
          }
        }}>Remove connection</button>}
      </div>
    </form> : <>
      <ul aria-label="Available connections">
        {[{ ...blank, label: 'Built-in Ollama' }, ...connections].map(profile => <li key={profile.id}>
          <div><strong>{profile.label}</strong><small>{profile.id ? `${profile.baseUrl ? new URL(profile.baseUrl).host : providerLabels[profile.provider]} · ${profile.model}` : 'Local'}</small></div>
          <div className="connection-actions">
            {profile.id === selectedId ? <span className="connection-default">Default</span> :
              <button type="button" className="text-button" aria-label={`Use ${profile.label} as default`} onClick={() => {
                title.current?.focus();
                selectConnection(profile.id);
                setStatus(`${profile.label} is now the default.`);
              }}>Use as default</button>}
            {profile.id && <button type="button" className="text-button" aria-label={`Edit ${profile.label}`} onClick={() => {
              setStatus('');
              setDraft({ ...profile, apiKey: '' });
            }}>Edit</button>}
          </div>
        </li>)}
      </ul>
      <button type="button" className="secondary" onClick={() => { setStatus(''); setDraft(blank); }}>Add connection</button>
    </>}
    <small role="status">{status}</small>
  </section>;
}
