// ======================================================
// HTML SECURITY
// ======================================================

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// ======================================================
// EMAIL HEADER SECURITY
// ======================================================

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function safeHeader(value: string): string {
  const cleaned = value.trim();

  if (!cleaned || hasControlCharacters(cleaned)) {
    throw new Error('Invalid email header');
  }

  return cleaned;
}

export function validEmail(value: string): boolean {
  return (
    value.length <= 254 &&
    /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value) &&
    !hasControlCharacters(value)
  );
}

// ======================================================
// SAFE WEBSITE AND TRACKING LINKS
// ======================================================

export function safeUrl(value?: string | null): string | undefined {
  if (!value) return undefined;

  try {
    const url = new URL(value);

    const localDevelopment =
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(url.hostname);

    if (url.protocol !== 'https:' && !localDevelopment) {
      return undefined;
    }

    if (url.username || url.password) {
      return undefined;
    }

    return url.href;
  } catch {
    return undefined;
  }
}

// ======================================================
// INDIAN CURRENCY
// ======================================================

export function formatCurrency(paise?: number): string {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) {
    return 'Not available';
  }

  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

// ======================================================
// INDIAN STANDARD TIME
// ======================================================

export function formatDateTime(timestamp?: number): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return 'Not available';
  }

  const date = new Date(timestamp * 1000);

  if (Number.isNaN(date.getTime())) {
    return 'Not available';
  }

  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}

// ======================================================
// CUSTOMER GREETING
// ======================================================

export function firstName(name?: string): string {
  const cleaned = name?.trim();

  if (!cleaned) {
    return 'Customer';
  }

  return cleaned.split(/\s+/)[0] || 'Customer';
}

// ======================================================
// UTF-8 BASE64
// ======================================================

export function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);

  let binary = '';

  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }

  return btoa(binary);
}

export function base64UrlUtf8(value: string): string {
  return base64Utf8(value)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
