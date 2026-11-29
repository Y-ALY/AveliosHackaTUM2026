export function isLoopback(host) {
  return host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

export function normalizeBaseUrl(input) {
  const value = input.trim();
  const authority = value.split('/')[2];
  if (!/^https?:\/\//i.test(value) || !authority || authority.includes('@') || /[?#\\\s]/.test(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'http:' && !isLoopback(url.hostname)) return;
  return url.href.replace(/\/+$/, '');
}
