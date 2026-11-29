import express from 'express';
import { randomUUID } from 'node:crypto';
import { auth, Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { isLoopback } from '../../shared/ai-endpoint.js';

const endpoint = new URL('https://mcp.notion.com/mcp');
const callback = '/api/notion/callback';
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function installNotion(app) {
  const sessions = new Map();
  const registrations = new Map();
  const router = express.Router();
  app.use('/api/notion', router);
  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  router.post('/connect', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    const origin = req.get('Origin');
    const url = URL.canParse(origin) && new URL(origin);
    const trusted = url && (isLoopback(url.hostname) || (url.protocol === 'https:' && url.origin === process.env.NOTION_APP_ORIGIN));
    if (!trusted || (req.get('Sec-Fetch-Site') && req.get('Sec-Fetch-Site') !== 'same-origin')) return res.sendStatus(403);
    const tab = req.body?.tab;
    if (typeof tab !== 'string' || !uuid.test(tab) || sessions.has(tab)) return res.sendStatus(400);

    const state = randomUUID();
    const redirectUrl = url.origin + callback;
    const session = { state, connected: false };
    const provider = {
      redirectUrl, state: () => state,
      clientMetadata: { client_name: 'Cue clinical notes', redirect_uris: [redirectUrl],
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
      clientInformation: () => registrations.get(redirectUrl),
      saveClientInformation: info => registrations.set(redirectUrl, info),
      saveDiscoveryState: info => { session.discovery = info; },
      discoveryState: () => session.discovery,
      saveCodeVerifier: value => { session.verifier = value; },
      codeVerifier: () => session.verifier,
      tokens: () => session.tokens,
      saveTokens: value => { session.tokens = value; },
      redirectToAuthorization: value => {
        if (session.connected) {
          sessions.delete(tab);
          throw new Error('Reconnect to Notion.');
        }
        session.authorize = value;
      },
    };
    session.provider = provider;
    sessions.set(tab, session);
    session.timer = setTimeout(() => sessions.delete(tab), 600000).unref();
    try {
      await auth(provider, { serverUrl: endpoint, scope: 'default' });
      // Bind the consent callback to the browser that opened the form as well as its random state.
      res.cookie('cue_notion_' + state, tab, { httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', path: callback, maxAge: 600000 });
      return res.redirect(303, session.authorize.href);
    } catch {
      clearTimeout(session.timer);
      sessions.delete(tab);
      return res.status(502).type('text').send('Could not start the Notion connection. Close this tab and try again from Cue.');
    }
  });

  router.get('/callback', async (req, res) => {
    const { state, code, iss } = req.query;
    if (typeof state !== 'string' || !uuid.test(state)) return res.sendStatus(400);
    const cookie = 'cue_notion_' + state;
    const tab = req.get('Cookie')?.split(/;\s*/).find(item => item.startsWith(cookie + '='))?.slice(cookie.length + 1);
    const session = sessions.get(tab);
    if (!session || session.state !== state) return res.status(400).send('This connection request has expired. Return to Cue to reconnect.');
    delete session.state;
    clearTimeout(session.timer);
    res.clearCookie(cookie, { path: callback });
    try {
      if (typeof code !== 'string' || (iss !== undefined && typeof iss !== 'string')) throw new Error();
      const result = await auth(session.provider, { serverUrl: endpoint, authorizationCode: code, iss });
      if (result !== 'AUTHORIZED') throw new Error();
      delete session.verifier;
      delete session.authorize;
      session.connected = true;
      session.timer = setTimeout(() => sessions.delete(tab), 8 * 3600000).unref();
      return res.type('text').send('Notion connected. Close this tab and return to Cue to export your reviewed notes.');
    } catch {
      sessions.delete(tab);
      return res.status(400).type('text').send('Notion was not connected. Close this tab and try again from Cue.');
    }
  });

  router.use((req, res, next) => {
    const tab = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    const session = sessions.get(tab);
    if (!session) return res.sendStatus(401);
    res.locals.tab = tab;
    res.locals.session = session;
    next();
  });
  router.get('/status', (_req, res) => res.json({ connected: res.locals.session.connected }));
  router.delete('/connection', (_req, res) => {
    clearTimeout(res.locals.session.timer);
    sessions.delete(res.locals.tab);
    res.sendStatus(204);
  });
  router.post('/export', express.json({ limit: '256kb' }), async (req, res) => {
    if (!res.locals.session.connected) return res.sendStatus(401);
    const notes = req.body?.notes;
    if (typeof notes !== 'string' || !notes.trim() || Object.keys(req.body).length !== 1) return res.sendStatus(400);
    const client = new Client({ name: 'cue-notes', version: '1.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    try {
      await client.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: res.locals.session.provider }));
      const result = await client.callTool({ name: 'notion-create-pages', arguments: {
        creation_mode: 'draft', pages: [{ properties: { title: 'Clinical notes' }, content: notes }],
      } });
      if (result.isError) return res.status(422).json({ error: 'Notion could not create the page. Check workspace permissions and the note length.' });
      const data = result.structuredContent ?? JSON.parse(result.content.find(block => block.type === 'text')?.text ?? '{}');
      const id = data.pages?.[0]?.id;
      if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Missing page ID');
      return res.json({ url: 'https://www.notion.so/' + id.replaceAll('-', '') });
    } catch {
      if (!sessions.has(res.locals.tab)) return res.sendStatus(401);
      return res.status(502).json({ error: 'Cue could not confirm the export. Check your private pages in Notion before retrying.' });
    } finally {
      await client.close();
    }
  });
}
