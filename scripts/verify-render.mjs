import assert from 'node:assert/strict';

const origin = new URL(process.argv[2]);
const password = process.env.CUE_DEMO_PASSWORD;
assert.ok(password, 'Set CUE_DEMO_PASSWORD to the Render demo password.');
const headers = { authorization: 'Basic ' + Buffer.from('demo:' + password).toString('base64') };

assert.equal((await fetch(new URL('/healthz', origin))).status, 204);
for (const path of ['/student', '/teacher', '/api/health', '/api/v1/cases', '/case-api/api/v1/cases']) {
  const url = new URL(path, origin);
  assert.equal((await fetch(url)).status, 401, path);
  const response = await fetch(url, { headers });
  assert.equal(response.status, 200, path);
  if (path.endsWith('/cases')) assert.ok((await response.json()).some(item => item.id === 'wrist-fall'));
  else if (path === '/api/health') assert.equal((await response.json()).ok, true);
  else assert.match(await response.text(), /<div id="root">/);
}
console.log('Demo password, student and teacher pages, voice bridge, and both case API routes verified.');
