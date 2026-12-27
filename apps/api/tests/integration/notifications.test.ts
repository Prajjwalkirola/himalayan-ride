import { beforeEach, afterEach, expect, it, vi } from 'vitest';

import { migrate, newLocalDatabase } from './local-d1';

import { createBooking } from '../../src/domain/bookings';

import { trackingToken } from '../../src/domain/customer';

import { hashTrackingToken } from '../../src/domain/tracking-security';

import {
  deliverNotifications,
  deliverCustomerNotifications,
  type MailBindings,
} from '../../src/domain/notifications';

// ======================================================
// TEST CONFIGURATION
// ======================================================

let platform: Awaited<ReturnType<typeof newLocalDatabase>>;

let env: MailBindings;

let oauthStatus: number;
let gmailStatus: number;

let messages: string[];

let bookingId: string;
let reference: string;
let token: string;
let storedHash: string;

const TRACKING_PERIOD = 2592000;

const now = () => Math.floor(Date.now() / 1000);

// ======================================================
// MOCK EXTERNAL GMAIL REQUESTS
// ======================================================

const mockFetch = vi.fn(
  async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);

    if (url === 'https://oauth2.googleapis.com/token') {
      expect(String(init?.body)).toContain('grant_type=refresh_token');

      return new Response(
        JSON.stringify({
          access_token: 'fixture-access',
        }),
        {
          status: oauthStatus,
        },
      );
    }

    if (
      url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
    ) {
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer fixture-access',
      );

      const raw = JSON.parse(String(init?.body)).raw;

      messages.push(Buffer.from(raw, 'base64url').toString('utf8'));

      return new Response(
        JSON.stringify({
          id: 'fixture-message',
        }),
        {
          status: gmailStatus,
        },
      );
    }

    throw new Error('Unexpected network request');
  },
);

// ======================================================
// DATABASE HELPERS
// ======================================================

const owner = () =>
  env.DB.prepare(
    `
    SELECT
      status,
      attempt_count,
      next_attempt_at,
      error_category
    FROM notification_outbox
  `,
  ).first<{
    status: string;
    attempt_count: number;
    next_attempt_at: number;
    error_category: string | null;
  }>();

const customer = () =>
  env.DB.prepare(
    `
    SELECT
      status,
      attempts,
      due
    FROM customer_outbox
    WHERE booking_id = ?
      AND event = 'Booking received'
  `,
  )
    .bind(bookingId)
    .first<{
      status: string;
      attempts: number;
      due: number;
    }>();

// ======================================================
// FORCE RETRY TO BECOME DUE
// ======================================================

const due = async () => {
  await env.DB.batch([
    env.DB.prepare(`
      UPDATE notification_outbox

      SET next_attempt_at =
        MAX(created_at, unixepoch())

      WHERE status IN (
        'PENDING',
        'FAILED'
      )
    `),

    env.DB.prepare(`
      UPDATE customer_outbox

      SET due = unixepoch()

      WHERE status IN (
        'PENDING',
        'FAILED'
      )
    `),
  ]);
};

// ======================================================
// DELIVERY HELPERS
// ======================================================

const deliver = () =>
  Promise.all([deliverNotifications(env), deliverCustomerNotifications(env)]);

// Decode both MIME alternatives independently. Never search encoded bodies
// for secrets: a negative assertion on Base64 text can pass incorrectly.
function customerMessage(): { text: string; html: string } {
  const message = messages.find((m) => m.includes('To: traveler@example.test'));
  expect(message).toBeDefined();
  const raw = message!.replace(/\r\n/g, '\n');
  const headerEnd = raw.indexOf('\n\n');
  expect(headerEnd).toBeGreaterThan(0);
  const headers = raw.slice(0, headerEnd);
  expect(headers).toMatch(/Content-Type: multipart\/alternative/i);
  const boundary = headers.match(/boundary="([^"\n]+)"/i)?.[1];
  expect(boundary).toBeDefined();
  const sections = raw.slice(headerEnd + 2).split(`--${boundary}`);
  expect(sections[sections.length - 1]?.trim()).toBe('--');
  const parts = sections.slice(1, -1);
  expect(parts).toHaveLength(2);

  function decode(part: string, type: string): string {
    const normalized = part.replace(/^\n/, '');
    const end = normalized.indexOf('\n\n');
    expect(end).toBeGreaterThan(0);
    const partHeaders = normalized.slice(0, end);
    expect(partHeaders).toContain(`Content-Type: ${type}; charset=UTF-8`);
    expect(partHeaders).toMatch(/Content-Transfer-Encoding: base64/i);
    const encoded = normalized.slice(end + 2).replace(/\s/g, '');
    expect(encoded).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    const decoded = Buffer.from(encoded, 'base64');
    expect(decoded.toString('base64')).toBe(encoded);
    return decoded.toString('utf8');
  }

  const text = decode(parts[0]!, 'text/plain');
  const relatedPart = parts[1]!.replace(/^\n/, '');
  const relatedEnd = relatedPart.indexOf('\n\n');
  expect(relatedEnd).toBeGreaterThan(0);
  const relatedHeaders = relatedPart.slice(0, relatedEnd);
  expect(relatedHeaders).toMatch(/Content-Type: multipart\/related/i);
  const relatedBoundary = relatedHeaders.match(/boundary="([^"\n]+)"/i)?.[1];
  expect(relatedBoundary).toBeDefined();
  const nested = relatedPart
    .slice(relatedEnd + 2)
    .split(`--${relatedBoundary}`);
  expect(nested[nested.length - 1]?.trim()).toBe('--');
  expect(nested.slice(1, -1)).toHaveLength(2);
  const html = decode(nested[1]!, 'text/html');
  const image = nested[2]!.replace(/^\n/, '');
  const imageEnd = image.indexOf('\n\n');
  expect(imageEnd).toBeGreaterThan(0);
  const imageHeaders = image.slice(0, imageEnd);
  expect(imageHeaders).toContain('Content-Type: image/png');
  expect(imageHeaders).toContain('Content-Disposition: inline');
  expect(imageHeaders).toContain('Content-Transfer-Encoding: base64');
  const cid = imageHeaders.match(/Content-ID: <([^>]+)>/i)?.[1];
  expect(cid).toBe('laadli-brand@laadlitravels.pages.dev');
  expect(html).toContain(`src="cid:${cid}"`);
  const encodedImage = image.slice(imageEnd + 2).replace(/\s/g, '');
  const png = Buffer.from(encodedImage, 'base64');
  expect(png.toString('base64')).toBe(encodedImage);
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.length).toBe(5013);
  expect(html).toMatch(/<html\b/i);
  expect(text).toContain('LAADLI TRAVELS');
  expect(html).toContain('LAADLI TRAVELS');
  return { text, html };
}

function expectValidTracking(message: ReturnType<typeof customerMessage>) {
  const url = new URL('/booking/track', 'https://example.test');
  url.hash = new URLSearchParams({ reference, token }).toString();
  expect(message.text).toContain(url.href);
  expect(message.html).toContain(`href="${url.href.replaceAll('&', '&amp;')}"`);
  for (const body of [message.text, message.html]) {
    expect(body).not.toContain(storedHash);
  }
}

function expectUnavailableTracking(
  message: ReturnType<typeof customerMessage>,
) {
  for (const body of [message.text, message.html]) {
    expect(body).toContain('Private booking access is currently unavailable');
    expect(body).not.toContain('/booking/track');
    expect(body).not.toContain(token);
    expect(body).not.toContain(storedHash);
  }
}

// ======================================================
// TRACKING FIXTURE HELPERS
// ======================================================

async function removeTracking() {
  await env.DB.prepare(
    `
    UPDATE bookings

    SET
      tracking_token_hash = NULL,
      tracking_expires_at = NULL,
      version = version + 1,
      updated_at = MAX(
        updated_at,
        unixepoch()
      )

    WHERE id = ?
  `,
  )
    .bind(bookingId)
    .run();
}

async function queueRecovery(): Promise<string> {
  const id = crypto.randomUUID();

  await env.DB.prepare(
    `
    INSERT INTO customer_outbox (
      id,
      booking_id,
      event,
      status,
      attempts,
      due
    )

    VALUES (
      ?,
      ?,
      'Tracking link requested',
      'PENDING',
      0,
      ?
    )
  `,
  )
    .bind(id, bookingId, now())
    .run();

  return id;
}

async function recoveryStatus(id: string) {
  return env.DB.prepare(
    `
    SELECT
      status,
      attempts

    FROM customer_outbox

    WHERE id = ?
  `,
  )
    .bind(id)
    .first<{
      status: string;
      attempts: number;
    }>();
}

// ======================================================
// BEFORE EACH TEST
// ======================================================

beforeEach(async () => {
  platform = await newLocalDatabase();

  // Synthetic credentials only.
  // No production Gmail credentials are used.

  env = {
    DB: platform.env.DB,

    GMAIL_CLIENT_ID: 'fixture-client',

    GMAIL_CLIENT_SECRET: 'fixture-secret',

    GMAIL_REFRESH_TOKEN: 'fixture-refresh',
    MAIL_FROM_EMAIL: 'sender@example.test',

    OWNER_NOTIFICATION_EMAIL: 'owner@example.test',

    CUSTOMER_TRACKING_SECRET: 'a'.repeat(64),

    CUSTOMER_SITE_URL: 'https://example.test',
  };

  await migrate(env.DB);

  const t = now();

  const draft = {
    customerName: 'Synthetic Traveler',
    customerPhone: '+12025550123',
    customerEmail: 'traveler@example.test',
    pickup: 'Fixture pickup',
    destination: 'Fixture tour',
    tripType: 'ONE_WAY' as const,
    requestedStart: t + 86400,
    requestedEnd: t + 90000,
    passengers: 4,
    privacyAcknowledgedAt: t,
    privacyPolicyVersion: '2026-12-10',
  };

  // Create isolated synthetic booking.

  const saved = await createBooking(env.DB, draft, crypto.randomUUID(), t);

  bookingId = saved.id;

  // Retrieve the public booking reference.

  const row = await env.DB.prepare(
    `
    SELECT public_reference

    FROM bookings

    WHERE id = ?
  `,
  )
    .bind(bookingId)
    .first<{
      public_reference: string;
    }>();

  if (!row) {
    throw Error('Booking fixture unavailable');
  }

  reference = row.public_reference;

  // Initialize tracking credentials.
  // createBooking() alone does not initialize them.

  token = await trackingToken(env, reference);

  storedHash = await hashTrackingToken(token);

  await env.DB.prepare(
    `
    UPDATE bookings

    SET
      tracking_token_hash = ?,

      tracking_expires_at = ?,

      version = version + 1,

      updated_at = MAX(
        updated_at,
        unixepoch()
      )

    WHERE id = ?
  `,
  )
    .bind(storedHash, draft.requestedEnd + TRACKING_PERIOD, bookingId)
    .run();

  // Initialize Gmail mock state.

  oauthStatus = 200;

  gmailStatus = 200;

  messages = [];

  mockFetch.mockClear();

  vi.stubGlobal('fetch', mockFetch);
}, 30000);

// ======================================================
// AFTER EACH TEST
// ======================================================

afterEach(async () => {
  vi.restoreAllMocks();

  vi.unstubAllGlobals();

  await platform?.dispose();
});

// ======================================================
// TEST 1: SUCCESSFUL DELIVERY AND PRIVACY
// ======================================================

it('delivers both queues and protects owner email privacy', async () => {
  await deliver();

  expect(await owner()).toMatchObject({
    status: 'SENT',
    attempt_count: 1,
  });

  expect(await customer()).toMatchObject({
    status: 'SENT',
    attempts: 1,
  });

  expect(messages).toHaveLength(2);

  const ownerMessage = messages.find((m) =>
    m.includes('To: owner@example.test'),
  )!;

  expect(ownerMessage).toBeDefined();

  expect(ownerMessage).not.toContain('Synthetic Traveler');

  expect(ownerMessage).not.toContain('traveler@example.test');

  expect(ownerMessage).not.toContain('+12025550123');

  expect(ownerMessage).not.toContain(token);

  expect(ownerMessage).not.toContain(storedHash);

  expectValidTracking(customerMessage());
});

// ======================================================
// TEST 2: OAUTH FAILURE RETRY
// ======================================================

it('schedules retry after OAuth failure', async () => {
  oauthStatus = 401;

  const t = now();

  await deliver();

  expect(messages).toHaveLength(0);

  expect(await owner()).toMatchObject({
    status: 'FAILED',
    attempt_count: 1,
    error_category: 'PROVIDER',
  });

  expect(await customer()).toMatchObject({
    status: 'FAILED',
    attempts: 1,
  });

  expect((await owner())!.next_attempt_at).toBeGreaterThanOrEqual(t + 120);

  expect((await customer())!.due).toBeGreaterThanOrEqual(t + 120);
});

// ======================================================
// TEST 3: GMAIL FAILURE RECOVERY
// ======================================================

it('recovers from Gmail API failure when retry becomes due', async () => {
  gmailStatus = 503;

  await deliver();

  expect(await owner()).toMatchObject({
    status: 'FAILED',
  });

  expect(await customer()).toMatchObject({
    status: 'FAILED',
  });

  gmailStatus = 200;

  await due();

  await deliver();

  expect(await owner()).toMatchObject({
    status: 'SENT',
    attempt_count: 2,
  });

  expect(await customer()).toMatchObject({
    status: 'SENT',
    attempts: 2,
  });
});

// ======================================================
// TEST 4: RETRY SCHEDULING
// ======================================================

it('skips retry before due time', async () => {
  oauthStatus = 503;

  await deliver();

  mockFetch.mockClear();

  await deliver();

  expect(mockFetch).not.toHaveBeenCalled();

  expect(await customer()).toMatchObject({
    attempts: 1,
  });

  expect(await owner()).toMatchObject({
    attempt_count: 1,
  });
});

// ======================================================
// TEST 5: DEAD LETTER AFTER FIVE FAILURES
// ======================================================

it('dead letters after five failed attempts', async () => {
  oauthStatus = 503;

  for (let i = 0; i < 5; i++) {
    await due();

    await deliver();
  }

  expect(await owner()).toMatchObject({
    status: 'DEAD_LETTER',
    attempt_count: 5,
  });

  expect(await customer()).toMatchObject({
    status: 'DEAD_LETTER',
    attempts: 5,
  });

  mockFetch.mockClear();

  await due();

  await deliver();

  expect(mockFetch).not.toHaveBeenCalled();
});

// ======================================================
// TEST 6: DO NOT RESEND SENT NOTIFICATIONS
// ======================================================

it('does not resend completed notifications', async () => {
  await deliver();

  mockFetch.mockClear();

  await deliver();

  expect(mockFetch).not.toHaveBeenCalled();
});

// ======================================================
// TEST 7: CONCURRENT DELIVERY PROTECTION
// ======================================================

it('prevents simultaneous claims of the same notification', async () => {
  await Promise.all([deliver(), deliver(), deliver()]);

  expect(messages).toHaveLength(2);

  expect(await owner()).toMatchObject({
    status: 'SENT',
    attempt_count: 1,
  });

  expect(await customer()).toMatchObject({
    status: 'SENT',
    attempts: 1,
  });
});

// ======================================================
// TEST 8: MISSING GMAIL CREDENTIALS
// ======================================================

it('skips delivery with missing credentials', async () => {
  delete env.GMAIL_REFRESH_TOKEN;

  await deliver();

  expect(mockFetch).not.toHaveBeenCalled();

  expect(await owner()).toMatchObject({
    status: 'PENDING',
    attempt_count: 0,
  });

  expect(await customer()).toMatchObject({
    status: 'PENDING',
    attempts: 0,
  });
});

// ======================================================
// TEST 9: INVALID OWNER EMAIL
// ======================================================

it('rejects invalid owner recipient configuration', async () => {
  env.OWNER_NOTIFICATION_EMAIL = 'invalid';

  await deliverNotifications(env);

  expect(mockFetch).not.toHaveBeenCalled();

  expect(await owner()).toMatchObject({
    status: 'PENDING',
    attempt_count: 0,
  });
});

// ======================================================
// TEST 10: INSECURE CUSTOMER WEBSITE
// ======================================================

it('skips insecure customer tracking site', async () => {
  env.CUSTOMER_SITE_URL = 'http://example.test';

  await deliverCustomerNotifications(env);

  expect(mockFetch).not.toHaveBeenCalled();

  expect(await customer()).toMatchObject({
    status: 'PENDING',
    attempts: 0,
  });
});

// ======================================================
// NEW SECURITY TESTS
// ======================================================

// ======================================================
// TEST 11: MISSING TRACKING HASH
// ======================================================

it('does not include private links when tracking credentials are missing', async () => {
  await removeTracking();

  await deliverCustomerNotifications(env);

  expect(await customer()).toMatchObject({
    status: 'SENT',
    attempts: 1,
  });

  expect(messages).toHaveLength(1);

  expectUnavailableTracking(customerMessage());
});

// ======================================================
// TEST 12: MISMATCHED TRACKING HASH
// ======================================================

it('does not include private links when stored tracking hash is invalid', async () => {
  await env.DB.prepare(
    `
      UPDATE bookings

      SET
        tracking_token_hash = ?,

        version = version + 1,

        updated_at = MAX(
          updated_at,
          unixepoch()
        )

      WHERE id = ?
    `,
  )
    .bind('b'.repeat(64), bookingId)
    .run();

  await deliverCustomerNotifications(env);

  expect(await customer()).toMatchObject({
    status: 'SENT',
    attempts: 1,
  });

  expectUnavailableTracking(customerMessage());
});

// ======================================================
// TEST 13: EXPIRED TRACKING CREDENTIALS
// ======================================================

it('does not distribute expired tracking credentials', async () => {
  // Advance application time beyond the
  // tracking validity period without changing
  // the system clock or production database.

  const future = Date.now() + 40 * 24 * 60 * 60 * 1000;

  const clock = vi.spyOn(Date, 'now').mockReturnValue(future);

  try {
    await deliverCustomerNotifications(env);

    expect(await customer()).toMatchObject({
      status: 'SENT',
      attempts: 1,
    });

    expectUnavailableTracking(customerMessage());
  } finally {
    clock.mockRestore();
  }
});

// ======================================================
// TEST 14: INVALID RECOVERY LINK SUPPRESSION
// ======================================================

it('dead letters recovery emails when tracking credentials are invalid', async () => {
  // Deliver original booking notification.

  await deliverCustomerNotifications(env);

  messages.length = 0;

  mockFetch.mockClear();

  // Remove tracking credentials.

  await removeTracking();

  const recoveryId = await queueRecovery();

  await deliverCustomerNotifications(env);

  expect(await recoveryStatus(recoveryId)).toMatchObject({
    status: 'DEAD_LETTER',
    attempts: 1,
  });

  expect(messages).toHaveLength(0);

  expect(mockFetch).not.toHaveBeenCalled();
});

// ======================================================
// TEST 15: VALID RECOVERY EMAIL
// ======================================================

it('delivers recovery emails containing valid private tracking links', async () => {
  await deliverCustomerNotifications(env);

  messages.length = 0;

  mockFetch.mockClear();

  const recoveryId = await queueRecovery();

  await deliverCustomerNotifications(env);

  expect(await recoveryStatus(recoveryId)).toMatchObject({
    status: 'SENT',
    attempts: 1,
  });

  expect(messages).toHaveLength(1);

  const message = customerMessage();
  expect(message.text).toContain('Your Private Booking Link');
  expect(message.html).toContain('Your Private Booking Link');
  expectValidTracking(message);
});

// ======================================================
// TEST 16: INVALID WEBSITE URL CONFIGURATION
// ======================================================

it('rejects malformed and unsafe customer website URLs', async () => {
  const invalidUrls = [
    'not-a-valid-url',

    'ftp://example.test',

    'http://example.test',

    'https://user:password@example.test',

    'https://example.test/?query=value',

    'https://example.test/#fragment',
  ];

  for (const url of invalidUrls) {
    env.CUSTOMER_SITE_URL = url;

    await deliverCustomerNotifications(env);

    expect(mockFetch).not.toHaveBeenCalled();

    expect(await customer()).toMatchObject({
      status: 'PENDING',
      attempts: 0,
    });
  }
});

it('delivers both booking queues through Apps Script without Gmail credentials', async () => {
  env.MAIL_TRANSPORT = 'apps-script';
  env.APPS_SCRIPT_MAIL_URL = 'https://script.google.com/macros/s/fixture/exec';
  env.APPS_SCRIPT_MAIL_SECRET = 'b'.repeat(64);
  delete env.GMAIL_CLIENT_ID;
  delete env.GMAIL_CLIENT_SECRET;
  delete env.GMAIL_REFRESH_TOKEN;
  const sent: Array<{
    id: string;
    to: string;
    html?: string;
    inlineLogo?: { cid: string };
  }> = [];
  const relay = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const payload = JSON.parse(JSON.parse(String(init?.body)).payload);
    sent.push(payload);
    return Response.json({ id: payload.id, status: 'SENT' });
  });
  vi.stubGlobal('fetch', relay);
  await deliver();
  expect(relay).toHaveBeenCalledTimes(2);
  expect(sent.map((msg) => msg.to).sort()).toEqual([
    'owner@example.test',
    'traveler@example.test',
  ]);
  expect(sent.find((msg) => msg.to === 'owner@example.test')).toMatchObject({
    html: expect.stringContaining('href="https://example.test/admin"'),
  });
  expect(sent.find((msg) => msg.to === 'traveler@example.test')).toMatchObject({
    html: expect.stringContaining('cid:laadli-brand'),
    inlineLogo: { cid: 'laadli-brand' },
  });
  expect(await owner()).toMatchObject({ status: 'SENT', attempt_count: 1 });
  expect(await customer()).toMatchObject({ status: 'SENT', attempts: 1 });
});

it('defers quota exhaustion and keeps ambiguous sends from automatically retrying', async () => {
  env.MAIL_TRANSPORT = 'apps-script';
  env.APPS_SCRIPT_MAIL_URL = 'https://script.google.com/macros/s/fixture/exec';
  env.APPS_SCRIPT_MAIL_SECRET = 'b'.repeat(64);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(JSON.parse(String(init?.body)).payload);
      return Response.json({
        id: payload.id,
        status: payload.to === 'owner@example.test' ? 'QUOTA' : 'UNCERTAIN',
      });
    }),
  );
  await deliver();
  expect(await owner()).toMatchObject({
    status: 'FAILED',
    error_category: 'RATE_LIMIT',
  });
  expect((await owner())!.next_attempt_at).toBeGreaterThan(now() + 86000);
  expect(await customer()).toMatchObject({
    status: 'DEAD_LETTER',
    attempts: 1,
  });
});

it('renders email support contacts from environment variables instead of fixed values', async () => {
  env.PUBLIC_BUSINESS_PHONE = '+919000000000';
  env.PUBLIC_BUSINESS_EMAIL = 'support@example.test';
  await deliver();
  const customerRaw = messages.find((message) =>
    message.includes('To: traveler@example.test'),
  )!;
  expect(customerRaw).toContain('Reply-To: support@example.test');
  expect(customerRaw).toContain('<sender@example.test>');
  const message = customerMessage();
  expect(message.html).toContain('tel:+919000000000');
  expect(message.html).toContain('mailto:support@example.test');
  expect(message.text).toContain('+919000000000');
  expect(message.text).toContain('support@example.test');
  expect(message.html).not.toContain('owner@example.test');
});

it('does not expose a private owner email as public contact when support configuration is absent', async () => {
  env.PUBLIC_BUSINESS_PHONE = 'invalid';
  env.PUBLIC_BUSINESS_EMAIL = 'invalid';
  await deliver();
  const raw = messages.find((message) =>
    message.includes('To: traveler@example.test'),
  )!;
  expect(raw).not.toContain('Reply-To:');
  const message = customerMessage();
  expect(message.html).not.toContain('mailto:');
  expect(message.html).not.toContain('tel:');
  expect(message.html).not.toContain('owner@example.test');
});

it('includes a normal authenticated admin CTA in the Gmail booking email and no private information in its URL', async () => {
  await deliver();
  const raw = messages
    .find((msg) => msg.includes('To: owner@example.test'))!
    .replace(/\r\n/g, '\n');
  const boundary = raw
    .slice(0, raw.indexOf('\n\n'))
    .match(/boundary="([^"\n]+)"/i)?.[1];
  expect(boundary).toBeDefined();
  const parts = raw
    .slice(raw.indexOf('\n\n') + 2)
    .split('--' + boundary)
    .slice(1, -1);
  expect(parts).toHaveLength(2);
  const decoded = parts.map((part) => {
    const end = part.indexOf('\n\n', 1);
    return Buffer.from(
      part.slice(end + 2).replace(/\s/g, ''),
      'base64',
    ).toString('utf8');
  });
  expect(decoded[0]).toContain(
    'Open Admin Dashboard: https://example.test/admin',
  );
  expect(decoded[1]).toContain('href="https://example.test/admin"');
  expect(decoded[1]).toContain('Open Admin Dashboard');
  expect(decoded[1]).toContain('New booking request');
  const links = [...decoded[1]!.matchAll(/href="([^"]+)"/g)].map(
    (match) => match[1],
  );
  expect(links).toEqual([
    'https://example.test/admin',
    'https://example.test/admin',
  ]);
  for (const body of decoded) {
    expect(body).not.toContain('traveler@example.test');
    expect(body).not.toContain('Synthetic Traveler');
    expect(body).not.toContain(token);
    expect(body).not.toContain(storedHash);
  }
});

it('sends the owner message without a link when the site origin is invalid', async () => {
  env.MAIL_TRANSPORT = 'apps-script';
  env.APPS_SCRIPT_MAIL_URL = 'https://script.google.com/macros/s/fixture/exec';
  env.APPS_SCRIPT_MAIL_SECRET = 'b'.repeat(64);
  env.CUSTOMER_SITE_URL = 'https://example.test/?unsafe=1';
  const sent: Array<{ html: string; text: string }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(JSON.parse(String(init?.body)).payload);
      sent.push(payload);
      return Response.json({ id: payload.id, status: 'SENT' });
    }),
  );
  await deliverNotifications(env);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.html).not.toContain('href=');
  expect(sent[0]?.text).not.toContain('https://example.test');
  expect(await owner()).toMatchObject({ status: 'SENT' });
});
