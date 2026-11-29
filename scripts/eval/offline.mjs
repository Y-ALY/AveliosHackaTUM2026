export async function requireOfflineCaseService(api) {
  const url = new URL('/api/v1/dialogue-health?check_models=false', api);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('Use a loopback case service for bulk evaluation.');
  }
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok || (await response.json()).bulk_evaluation_safe !== true) {
    throw new Error('Bulk evaluation requires a local or authored case service with offline evaluation and improvisation.');
  }
}
