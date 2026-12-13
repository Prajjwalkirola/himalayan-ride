function parseOrigin(value: string, label: string): URL {
  const invalid = () => new Error(`${label} must be a bare URL origin.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  if (url.href !== `${url.origin}/`) throw invalid();
  return url;
}

export function canonicalOrigin(value?: string): string | undefined {
  if (!value) return undefined;
  const url = parseOrigin(value, 'PUBLIC_SITE_URL');
  if (url.protocol !== 'https:') {
    throw new Error('PUBLIC_SITE_URL must use HTTPS.');
  }
  return url.origin;
}

export function localApiOrigin(value?: string): string {
  const url = parseOrigin(value || 'http://127.0.0.1:8787', 'API_LOCAL_ORIGIN');
  const isLoopback =
    url.hostname === 'localhost' ||
    url.hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  if (!isLoopback || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error(
      'API_LOCAL_ORIGIN must use a loopback HTTP or HTTPS origin.',
    );
  }
  return url.origin;
}
