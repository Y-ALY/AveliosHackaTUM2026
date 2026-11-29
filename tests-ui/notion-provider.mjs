import { createHash } from 'node:crypto';

const issuer = 'https://mcp.notion.com';
const endpoint = issuer + '/mcp';

export async function notionProvider(url, init) {
  const request = new Request(url, init);
  const path = new URL(request.url).pathname;
  if (path.startsWith('/.well-known/oauth-protected-resource')) {
    return Response.json({ resource: endpoint, authorization_servers: [issuer], scopes_supported: ['default'] });
  }
  if (path.startsWith('/.well-known/oauth-authorization-server')) {
    return Response.json({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      registration_endpoint: issuer + '/register', response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true });
  }
  if (path === '/register') {
    const metadata = await request.json();
    return Response.json({ ...metadata, client_id: 'cue-test-client' }, { status: 201 });
  }
  if (path === '/token') {
    const params = new URLSearchParams(await request.text());
    if (params.get('grant_type') === 'refresh_token' && params.get('refresh_token') === 'fixture-refresh') {
      return Response.json({ access_token: 'fixture-access', refresh_token: 'rotated-refresh', token_type: 'Bearer', expires_in: 3600 });
    }
    const challenge = createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url');
    if (params.get('code') !== challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    // Reject the first bearer at the resource so the export also exercises OAuth refresh.
    return Response.json({ access_token: 'expired-access', refresh_token: 'fixture-refresh', token_type: 'Bearer', expires_in: 1 });
  }
  if (path !== '/mcp') throw new Error('Unexpected Notion fixture endpoint: ' + path);
  if (request.headers.get('authorization') !== 'Bearer fixture-access') return new Response(null, { status: 401,
    headers: { 'www-authenticate': 'Bearer resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource/mcp"' } });
  const { id, method, params } = await request.json();
  const reply = result => Response.json({ jsonrpc: '2.0', id, result });
  if (method === 'server/discover') return reply({ supportedVersions: ['2026-07-28'], capabilities: { tools: {} },
    serverInfo: { name: 'notion-fixture', version: '1' } });
  if (method === 'tools/list') return reply({ tools: [{ name: 'notion-create-pages', inputSchema: { type: 'object' } }] });
  const expected = { creation_mode: 'draft', pages: [{ properties: { title: 'Clinical notes' }, content: 'Student reviewed this note.' }] };
  if (method !== 'tools/call' || params.name !== 'notion-create-pages'
    || JSON.stringify(params.arguments) !== JSON.stringify(expected)) return reply({ resultType: 'complete', isError: true, content: [{ type: 'text', text: 'Unexpected export' }] });
  return reply({ resultType: 'complete', content: [{ type: 'text', text: JSON.stringify({ pages: [{ id: '12345678-0000-4000-8000-000000000001' }] }) }] });
}
