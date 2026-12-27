import { buildMimeMessage } from './mime';
import type { MimeEmail } from './types';
import { base64UrlUtf8, safeHeader, validEmail } from './utils';

export interface MailConfiguration {
  MAIL_TRANSPORT?: string;
  // Public contact settings are deliberately separate from the private owner inbox.
  PUBLIC_BUSINESS_PHONE?: string;
  PUBLIC_BUSINESS_EMAIL?: string;
  MAIL_FROM_EMAIL?: string;
  APPS_SCRIPT_MAIL_URL?: string;
  APPS_SCRIPT_MAIL_SECRET?: string;
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REFRESH_TOKEN?: string;
}

type MailMessage = Pick<MimeEmail, 'to' | 'subject' | 'text'> &
  Partial<Pick<MimeEmail, 'html' | 'inlineLogo' | 'replyTo'>>;

export function publicContact(env: MailConfiguration) {
  const phone = env.PUBLIC_BUSINESS_PHONE?.trim() ?? '';
  const email = env.PUBLIC_BUSINESS_EMAIL?.trim() ?? '';
  return {
    phone: /^\+91[6-9]\d{9}$/.test(phone) ? phone : '',
    email: validEmail(email) && !/[?&#]/.test(email) ? email : '',
  };
}

const encoder = new TextEncoder();
const relayUrl =
  /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const relaySecret = /^[a-f0-9]{64}$/i;

export function mailConfigured(env: MailConfiguration): boolean {
  switch (env.MAIL_TRANSPORT || 'gmail') {
    case 'gmail':
      return Boolean(
        env.GMAIL_CLIENT_ID &&
        env.GMAIL_CLIENT_SECRET &&
        env.GMAIL_REFRESH_TOKEN &&
        validEmail(env.MAIL_FROM_EMAIL ?? ''),
      );
    case 'apps-script':
      return (
        relayUrl.test(env.APPS_SCRIPT_MAIL_URL ?? '') &&
        relaySecret.test(env.APPS_SCRIPT_MAIL_SECRET ?? '')
      );
    default:
      return false;
  }
}

// Never include provider bodies, addresses, credentials or content in exceptions.
export class MailDeliveryError extends Error {
  constructor(
    public readonly category:
      'RATE_LIMIT' | 'PROVIDER' | 'NETWORK' | 'CONFIGURATION' | 'UNKNOWN',
    public readonly permanent = false,
  ) {
    super('Mail delivery: ' + category);
  }
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

async function sendViaRelay(
  env: MailConfiguration,
  eventKey: string,
  email: MailMessage,
) {
  const id = hex(
    await crypto.subtle.digest('SHA-256', encoder.encode(eventKey)),
  );
  const payload = JSON.stringify({ id, ...email });
  const ts = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(env.APPS_SCRIPT_MAIL_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = hex(
    await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(`v1\n${ts}\n${payload}`),
    ),
  );
  let response: Response;
  try {
    response = await fetch(env.APPS_SCRIPT_MAIL_URL!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ts, payload, signature }),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    // ContentService serves its result at a one-time Google URL. Never forward
    // the signed POST or mail content, or follow arbitrary redirects.
    if (response.status === 302 || response.status === 303) {
      const location = new URL(response.headers.get('Location') ?? '');
      if (
        location.origin !== 'https://script.googleusercontent.com' ||
        location.username ||
        location.password
      ) {
        throw new MailDeliveryError('CONFIGURATION');
      }
      response = await fetch(location.href, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
    }
  } catch (error) {
    if (error instanceof MailDeliveryError) throw error;
    throw new MailDeliveryError('NETWORK');
  }
  if (!response.ok) throw new MailDeliveryError('PROVIDER');
  let result: { id?: string; status?: string };
  try {
    result = (await response.json()) as typeof result;
  } catch {
    throw new MailDeliveryError('PROVIDER');
  }
  if (!result || result.id !== id) throw new MailDeliveryError('PROVIDER');
  switch (result.status) {
    case 'SENT':
    case 'ALREADY_SENT':
      return;
    case 'QUOTA':
      throw new MailDeliveryError('RATE_LIMIT');
    case 'UNCERTAIN':
      // MailApp may have accepted the send before its acknowledgement was lost.
      // Do not automatically generate another delivery.
      throw new MailDeliveryError('UNKNOWN', true);
    case 'INVALID':
      throw new MailDeliveryError('CONFIGURATION', true);
    default:
      throw new MailDeliveryError('PROVIDER');
  }
}

async function sendViaGmail(
  env: MailConfiguration,
  email: MailMessage,
  raw?: string,
) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID!,
      client_secret: env.GMAIL_CLIENT_SECRET!,
      refresh_token: env.GMAIL_REFRESH_TOKEN!,
      grant_type: 'refresh_token',
    }),
  });
  if (!response.ok) throw new MailDeliveryError('PROVIDER');
  const data = (await response.json()) as { access_token?: string };
  if (typeof data.access_token !== 'string' || !data.access_token) {
    throw new MailDeliveryError('PROVIDER');
  }
  const message =
    raw ??
    `From: ${env.MAIL_FROM_EMAIL}\r\nTo: ${email.to}\r\n${email.replyTo ? `Reply-To: ${email.replyTo}\r\n` : ''}Subject: ${email.subject}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${email.text}`;
  const sent = await fetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${data.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: base64UrlUtf8(message) }),
    },
  );
  if (!sent.ok) throw new MailDeliveryError('PROVIDER');
}

export async function sendMail(
  env: MailConfiguration,
  eventKey: string,
  email: MailMessage | MimeEmail,
) {
  if (!mailConfigured(env)) throw new MailDeliveryError('CONFIGURATION');
  if (!validEmail(email.to)) throw new MailDeliveryError('CONFIGURATION', true);
  const subject = safeHeader(email.subject);
  // Explicit allowlist: never send Gmail credentials or other bindings to Apps Script.
  const replyTo = publicContact(env).email;
  const message = {
    to: email.to,
    subject,
    text: email.text,
    ...(replyTo ? { replyTo } : {}),
    ...(email.html ? { html: email.html } : {}),
    ...(email.inlineLogo ? { inlineLogo: email.inlineLogo } : {}),
  };
  if (env.MAIL_TRANSPORT === 'apps-script') {
    await sendViaRelay(env, eventKey, message);
  } else {
    await sendViaGmail(
      env,
      message,
      'fromEmail' in email
        ? buildMimeMessage({
            ...email,
            fromEmail: env.MAIL_FROM_EMAIL!,
            replyTo,
          })
        : undefined,
    );
  }
}
