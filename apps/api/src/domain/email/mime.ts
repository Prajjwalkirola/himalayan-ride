import type { MimeEmail } from './types';

import { safeHeader, validEmail, base64Utf8, base64UrlUtf8 } from './utils';

// ======================================================
// EMAIL ADDRESS VALIDATION
// ======================================================

function validateAddress(value: string): string {
  const address = safeHeader(value);

  if (!validEmail(address)) {
    throw new Error('Invalid email address');
  }

  return address;
}

// ======================================================
// RFC 2047 HEADER ENCODING
// ======================================================

function encodeHeader(value: string): string {
  const cleaned = safeHeader(value);

  const words: string[] = [];
  let chunk = '';

  const encoder = new TextEncoder();

  for (const character of cleaned) {
    if (encoder.encode(chunk + character).length > 42) {
      words.push(`=?UTF-8?B?${base64Utf8(chunk)}?=`);

      chunk = '';
    }

    chunk += character;
  }

  if (chunk) {
    words.push(`=?UTF-8?B?${base64Utf8(chunk)}?=`);
  }

  return words.join('\r\n ');
}

// ======================================================
// BASE64 MIME BODY ENCODING
// ======================================================

function encodeBody(value: string): string {
  const normalized = value.replace(/\r\n|\r|\n/g, '\r\n');

  const encoded = base64Utf8(normalized);

  return encoded.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

// ======================================================
// MULTIPART EMAIL GENERATOR
// ======================================================

export function buildMimeMessage(email: MimeEmail): string {
  const from = validateAddress(email.fromEmail);
  const to = validateAddress(email.to);
  const replyTo = email.replyTo ? validateAddress(email.replyTo) : null;

  const senderName = encodeHeader(email.fromName);
  const subject = encodeHeader(email.subject);

  const boundary = `laadli_${crypto.randomUUID().replaceAll('-', '')}`;

  const related = `related_${crypto.randomUUID().replaceAll('-', '')}`;
  const logo = email.inlineLogo;
  if (
    logo &&
    (!/^[A-Za-z0-9._@-]+$/.test(logo.cid) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(logo.base64))
  ) {
    throw new Error('Invalid inline logo');
  }
  const htmlPart = [
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(email.html),
    '',
  ];
  const message = [
    `From: ${senderName} <${from}>`,
    `To: ${to}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',

    'Content-Type: multipart/alternative;',
    ` boundary="${boundary}"`,

    '',

    // Plain-text alternative

    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(email.text),
    '',

    // Professional HTML email

    `--${boundary}`,
    ...(logo
      ? [
          'Content-Type: multipart/related; type="text/html";',
          ` boundary="${related}"`,
          '',
          `--${related}`,
          ...htmlPart,
          `--${related}`,
          'Content-Type: image/png; name="email-brand.png"',
          'Content-Transfer-Encoding: base64',
          `Content-ID: <${logo.cid}>`,
          'Content-Disposition: inline; filename="email-brand.png"',
          '',
          logo.base64.match(/.{1,76}/g)!.join('\r\n'),
          '',
          `--${related}--`,
          '',
        ]
      : htmlPart),

    `--${boundary}--`,
    '',
  ].join('\r\n');

  return message;
}

// ======================================================
// GMAIL API RAW MESSAGE
// ======================================================

export function buildGmailRaw(email: MimeEmail): string {
  const mimeMessage = buildMimeMessage(email);

  return base64UrlUtf8(mimeMessage);
}
