import { beforeEach, afterEach, expect, it, vi } from 'vitest';

import { pbkdf2Sync } from 'node:crypto';

import app from '../../src/index';
import { transitionBooking } from '../../src/domain/bookings';
import {
  deliverBookingAdditionNotifications,
  deliverCustomerNotifications,
} from '../../src/domain/notifications';

import { migrate, newLocalDatabase } from './local-d1';

import type { BookingBindings } from '../../src/domain/public-booking';

import { hashTrackingToken } from '../../src/domain/tracking-security';

// ======================================================
// TEST CONFIGURATION
// ======================================================

let platform: Awaited<ReturnType<typeof newLocalDatabase>>;

let env: BookingBindings;

const origin = 'https://example.test';

const password = 'Synthetic-password-123';

const now = () => Math.floor(Date.now() / 1000);

let tasks: Promise<unknown>[];

const ctx = {
  waitUntil(p: Promise<unknown>) {
    tasks.push(p);
  },

  passThroughOnException() {},
} as ExecutionContext;

// ======================================================
// REQUEST HELPER
// ======================================================

async function request(
  path: string,
  body?: unknown,
  cookie?: string,
  extra: Record<string, string> = {},
) {
  if (
    path === 'public/modules' &&
    body &&
    typeof body === 'object' &&
    'action' in body
  )
    body = {
      ...body,
      turnstileToken: String(body.action) + ':' + crypto.randomUUID(),
    };
  return app.request(
    origin + '/api/v1/' + path,
    {
      method: body === undefined ? 'GET' : 'POST',

      headers: {
        Origin: origin,
        'Content-Type': 'application/json',

        ...(cookie ? { Cookie: cookie } : {}),

        ...extra,
      },

      ...(body === undefined
        ? {}
        : {
            body: JSON.stringify(body),
          }),
    },

    env,
    ctx,
  );
}

// ======================================================
// ADMIN LOGIN HELPER
// ======================================================

async function login() {
  const r = await request('admin/login', {
    username: 'admin',
    password,
  });

  expect(r.status).toBe(200);

  const cookie = r.headers.get('Set-Cookie')!;

  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Strict');
  expect(cookie).toContain('Secure');

  return cookie.split(';')[0]!;
}

// ======================================================
// ADMIN ACTION HELPER
// ======================================================

async function admin(body: unknown, cookie: string) {
  const response = await request('admin/modules', body, cookie);

  expect(response.status).toBe(200);
}

// ======================================================
// PUBLIC BOOKING TEST CONFIGURATION
// ======================================================

function configureBookingTest() {
  Object.assign(env, {
    TURNSTILE_SECRET_KEY: 'synthetic-turnstile-secret',

    TURNSTILE_HOSTNAME: 'example.test',

    GMAIL_CLIENT_ID: 'synthetic-client-id',

    GMAIL_CLIENT_SECRET: 'synthetic-client-secret',

    GMAIL_REFRESH_TOKEN: 'synthetic-refresh-token',
    MAIL_FROM_EMAIL: 'sender@example.test',

    OWNER_NOTIFICATION_EMAIL: 'owner@example.test',

    CUSTOMER_SITE_URL: origin,
  });

  // Mock Turnstile verification.
  // Block all other external network requests.

  vi.stubGlobal(
    'fetch',

    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;

      if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: 'example.test',
            action: String(
              (init?.body as URLSearchParams)?.get('response') ?? '',
            ).startsWith('synthetic-')
              ? 'booking'
              : String(
                  (init?.body as URLSearchParams)?.get('response') ?? '',
                ).split(':')[0],
          }),

          {
            status: 200,

            headers: {
              'Content-Type': 'application/json',
            },
          },
        );
      }

      throw new Error('External network disabled in integration tests');
    }),
  );
}

// ======================================================
// BEFORE EACH TEST
// ======================================================

beforeEach(async () => {
  tasks = [];

  platform = await newLocalDatabase();

  env = {
    DB: platform.env.DB,

    CUSTOMER_TRACKING_SECRET: 'a'.repeat(64),
  };

  await migrate(env.DB);

  const salt = 'ab'.repeat(16);

  const hash = pbkdf2Sync(
    password,
    Buffer.from(salt, 'hex'),
    100000,
    32,
    'sha256',
  ).toString('hex');

  await env.DB.prepare(
    `
    INSERT INTO owner_accounts (
      id,
      login_identifier,
      status,
      password_hash
    )
    VALUES (
      'himalayan-owner',
      'admin',
      'ACTIVE',
      ?
    )
  `,
  )
    .bind('pbkdf2-sha256:' + salt + ':' + hash)
    .run();

  configureBookingTest();
}, 30000);

// ======================================================
// AFTER EACH TEST
// ======================================================

afterEach(async () => {
  await Promise.allSettled(tasks);

  vi.unstubAllGlobals();

  await platform?.dispose();
});

// ======================================================
// TEST 1: ADMIN AUTHENTICATION
// ======================================================

it('protects admin routes, checks origin and revokes sessions on logout', async () => {
  expect((await request('admin/bookings')).status).toBe(401);

  expect(
    (
      await request('admin/login', {
        username: 'admin',
        password: 'wrong',
      })
    ).status,
  ).toBe(401);

  const c = await login();

  expect((await request('admin/bookings', undefined, c)).status).toBe(200);

  expect(
    (
      await request(
        'admin/modules',

        {
          action: 'unknown',
        },

        c,

        {
          Origin: 'https://other.test',
        },
      )
    ).status,
  ).toBe(403);

  expect((await request('admin/logout', {}, c)).status).toBe(200);

  expect((await request('admin/bookings', undefined, c)).status).toBe(401);
}, 30000);

// ======================================================
// TEST 2: EXPIRED ADMIN SESSION
// ======================================================

it('rejects expired admin sessions', async () => {
  const c = await login();

  await env.DB.prepare(
    `
      UPDATE admin_sessions
      SET
        created_at = unixepoch() - 20,
        expires_at = unixepoch() - 1
    `,
  ).run();

  expect((await request('admin/bookings', undefined, c)).status).toBe(401);
}, 30000);

// ======================================================
// TEST 3: PUBLIC CATALOG
// ======================================================

it('exposes only published packages and active verified vehicles', async () => {
  const c = await login();

  await admin(
    {
      action: 'vehicle',
      id: 'fixture-car',
      registrationNumber: 'TESTCAR01',
      title: 'Fixture car',
      manufacturer: 'Toyota',
      model: 'Innova',
      capacity: 6,
      turnaround: 60,
      active: true,
    },
    c,
  );

  const carDraft = {
    action: 'vehicle',
    id: 'invalid-car',
    title: 'Other fixture',
    manufacturer: 'Toyota',
    model: 'Innova',
    capacity: 6,
    turnaround: 60,
    active: true,
  };
  expect((await request('admin/modules', carDraft, c)).status).toBe(409);
  expect(
    (
      await request(
        'admin/modules',
        { ...carDraft, registrationNumber: 'test-car01' },
        c,
      )
    ).status,
  ).toBe(409);
  const pkg = {
    action: 'package',
    id: 'fixture-package',
    title: 'Fixture tour',
    description: 'Synthetic tour',
    duration: '4 hours',
    pickup: 'Fixture pickup',
    hours: 4,
    price: 250000,
    advance: 50000,
    auto: true,
  };

  await admin(
    {
      ...pkg,
      published: false,
    },
    c,
  );

  const catalog = async () => {
    const response = await request('catalog');

    return (await response.json()) as {
      packages: {
        id: string;
      }[];

      vehicles: {
        id: string;
      }[];
    };
  };

  expect((await catalog()).packages.some((p) => p.id === pkg.id)).toBe(false);

  await admin(
    {
      ...pkg,
      published: true,
    },
    c,
  );

  expect((await catalog()).packages.some((p) => p.id === pkg.id)).toBe(true);

  expect((await catalog()).vehicles.some((v) => v.id === 'fixture-car')).toBe(
    true,
  );

  // Advance cannot exceed the total package price.

  expect(
    (
      await request(
        'admin/modules',

        {
          ...pkg,
          advance: 300000,
        },

        c,
      )
    ).status,
  ).toBe(409);

  // Deactivated vehicles must disappear.

  await admin(
    {
      action: 'vehicle',
      id: 'fixture-car',
      registrationNumber: 'TESTCAR01',
      title: 'Fixture car',
      manufacturer: 'Toyota',
      model: 'Innova',
      capacity: 6,
      turnaround: 60,
      active: false,
    },
    c,
  );

  expect((await catalog()).vehicles.some((v) => v.id === 'fixture-car')).toBe(
    false,
  );
}, 30000);

// ======================================================
// TEST 4: PHOTOGRAPHY SLOT CONFLICTS
// ======================================================

it('prevents overlapping photography confirmations and releases cancelled slots', async () => {
  const c = await login();

  const start = now() + 86400;

  const photo = {
    action: 'photo',
    name: 'Fixture Person',
    email: 'photo@example.test',
    phone: '+12025550123',
    service: 'Wedding',
    venue: 'Fixture venue',
    start,
    end: start + 3600,
  };

  for (let i = 0; i < 2; i++) {
    expect((await request('public/modules', photo)).status).toBe(200);
  }

  const rows = (
    await env.DB.prepare(
      `
        SELECT id
        FROM photo_requests
        ORDER BY id
      `,
    ).all<{ id: string }>()
  ).results;

  expect(rows.length).toBe(2);

  const a = rows[0]!.id;
  const b = rows[1]!.id;

  // Confirm the first photography request.

  await admin(
    {
      action: 'photo-status',
      id: a,
      status: 'CONFIRMED',
    },
    c,
  );

  // Prevent overlapping confirmation.

  expect(
    (
      await request(
        'admin/modules',

        {
          action: 'photo-status',
          id: b,
          status: 'CONFIRMED',
        },

        c,
      )
    ).status,
  ).toBe(409);

  // Cancel the first booking.

  await admin(
    {
      action: 'photo-status',
      id: a,
      status: 'CANCELLED',
    },
    c,
  );

  // The second booking can now be confirmed.

  await admin(
    {
      action: 'photo-status',
      id: b,
      status: 'CONFIRMED',
    },
    c,
  );
}, 30000);

// ======================================================
// TEST 5: PUBLIC BOOKING, QUOTATION AND TRACKING SECURITY
// ======================================================

it('creates fixed fare quotations from stored prices and protects tracking data', async () => {
  configureBookingTest();

  const c = await login();

  // --------------------------------------------------
  // Enable public bookings.
  // --------------------------------------------------

  await env.DB.prepare(
    `
      UPDATE business_settings
      SET
        configuration_ready = 1,
        public_booking_enabled = 1
      WHERE id = 1
    `,
  ).run();

  // --------------------------------------------------
  // Configure vehicle.
  // --------------------------------------------------

  await admin(
    {
      action: 'vehicle',
      id: 'fixture-car',
      registrationNumber: 'TESTCAR01',
      title: 'Fixture car',
      manufacturer: 'Toyota',
      model: 'Innova',
      capacity: 6,
      turnaround: 60,
      active: true,
    },
    c,
  );

  // --------------------------------------------------
  // Configure automatic quotation package.
  // --------------------------------------------------

  await admin(
    {
      action: 'package',
      id: 'fixture-package',
      title: 'Fixture tour',
      description: 'Synthetic tour',
      duration: '4 hours',
      pickup: 'Fixture pickup',
      hours: 4,
      price: 250000,
      advance: 50000,
      auto: true,
      published: true,
    },
    c,
  );

  // --------------------------------------------------
  // Create synthetic booking data.
  // --------------------------------------------------

  const t = now();

  const start = t + 86400;

  const draft = {
    customerName: 'Synthetic Traveler',
    customerPhone: '+12025550123',
    customerEmail: 'traveler@example.test',
    pickup: 'Fixture pickup',
    destination: 'Fixture tour',
    tripType: 'ONE_WAY',
    requestedStart: start,
    requestedEnd: start + 14400,
    passengers: 4,
    privacyAcknowledgedAt: t,
    privacyPolicyVersion: '2026-12-10',
  };

  const idempotencyKey = crypto.randomUUID();

  const payload = {
    booking: draft,
    token: 'synthetic-turnstile-token',
    packageId: 'fixture-package',
  };

  // --------------------------------------------------
  // Create booking through actual public endpoint.
  // --------------------------------------------------

  const created = await request(
    'bookings',

    payload,

    undefined,

    {
      'Idempotency-Key': idempotencyKey,
    },
  );

  expect(created.status).toBe(201);

  const result = (await created.json()) as {
    reference: string;
    trackingToken: string;
  };

  const reference = result.reference;

  const token = result.trackingToken;

  expect(reference).toMatch(/^HR-[A-F0-9]{24}$/);

  expect(token).toMatch(/^[a-f0-9]{64}$/);

  // --------------------------------------------------
  // Verify stored tracking credentials.
  // --------------------------------------------------

  const row = await env.DB.prepare(
    `
      SELECT
        id,
        status,
        tracking_token_hash,
        tracking_expires_at,
        version
      FROM bookings
      WHERE public_reference = ?
    `,
  )
    .bind(reference)
    .first<{
      id: string;
      status: string;
      tracking_token_hash: string;
      tracking_expires_at: number;
      version: number;
    }>();

  expect(row).not.toBeNull();

  const bookingId = row!.id;

  const storedHash = await hashTrackingToken(token);

  expect(row!.status).toBe('QUOTED');

  expect(row!.tracking_token_hash).toBe(storedHash);

  expect(row!.tracking_token_hash).not.toBe(token);

  expect(row!.tracking_expires_at).toBe(draft.requestedEnd + 2592000);

  // --------------------------------------------------
  // Verify fixed fare quotation.
  // --------------------------------------------------

  const quote = await env.DB.prepare(
    `
      SELECT
        id,
        total_paise,
        advance_paise,
        status
      FROM quotations
      WHERE booking_id = ?
    `,
  )
    .bind(bookingId)
    .first<{ id: string }>();

  expect(quote).toMatchObject({
    total_paise: 250000,
    advance_paise: 50000,
    status: 'ISSUED',
  });

  // --------------------------------------------------
  // Verify idempotent booking replay.
  // --------------------------------------------------

  const replay = await request(
    'bookings',

    {
      ...payload,
      token: 'synthetic-turnstile-retry-token',
    },

    undefined,

    {
      'Idempotency-Key': idempotencyKey,
    },
  );

  expect(replay.status).toBe(201);

  expect(await replay.json()).toMatchObject({
    reference,
    trackingToken: token,
  });

  expect(
    await env.DB.prepare(
      `
        SELECT COUNT(*) AS n
        FROM bookings
      `,
    ).first('n'),
  ).toBe(1);

  expect(
    await env.DB.prepare(
      `
        SELECT COUNT(*) AS n
        FROM quotations
        WHERE booking_id = ?
      `,
    )
      .bind(bookingId)
      .first('n'),
  ).toBe(1);

  expect(
    await env.DB.prepare(
      `
        SELECT version
        FROM bookings
        WHERE id = ?
      `,
    )
      .bind(bookingId)
      .first('version'),
  ).toBe(row!.version);

  // Wait for background notification attempts.
  // External Gmail requests remain blocked.

  await Promise.allSettled(tasks);

  // --------------------------------------------------
  // Reject incorrect tracking token.
  // --------------------------------------------------

  expect(
    (
      await request(
        'bookings/track',

        {
          reference,
          token: '0'.repeat(64),
        },
      )
    ).status,
  ).toBe(404);

  // --------------------------------------------------
  // Verify correct tracking token.
  // --------------------------------------------------

  const tracked = await request(
    'bookings/track',

    {
      reference,
      token,
    },
  );

  expect(tracked.status).toBe(200);

  // --------------------------------------------------
  // Verify sensitive information is not exposed.
  // --------------------------------------------------

  const responseText = await tracked.text();

  expect(responseText).not.toContain(draft.customerEmail);

  expect(responseText).not.toContain(draft.customerPhone);

  expect(responseText).not.toContain(storedHash);

  expect(responseText).not.toContain(token);

  const responseData = JSON.parse(responseText);

  expect(responseData.data.booking).not.toHaveProperty('id');

  expect(responseData.data.booking).not.toHaveProperty('tracking_token_hash');

  expect(responseData.data.booking).not.toHaveProperty('tracking_expires_at');

  expect(responseData.data.booking).not.toHaveProperty('retention_eligible_at');

  expect(responseData.data.booking).not.toHaveProperty('terminal_at');

  expect(responseData.data.booking).not.toHaveProperty('created_at');

  // --------------------------------------------------
  // Reject mismatched stored tracking hash.
  // --------------------------------------------------

  await env.DB.prepare(
    `
      UPDATE bookings
      SET
        tracking_token_hash = ?,
        version = version + 1,
        updated_at = MAX(updated_at, unixepoch())
      WHERE id = ?
    `,
  )
    .bind('b'.repeat(64), bookingId)
    .run();

  expect((await request('bookings/track', { reference, token })).status).toBe(
    404,
  );

  // Restore correct tracking hash.

  await env.DB.prepare(
    `
      UPDATE bookings
      SET
        tracking_token_hash = ?,
        version = version + 1,
        updated_at = MAX(updated_at, unixepoch())
      WHERE id = ?
    `,
  )
    .bind(storedHash, bookingId)
    .run();

  // --------------------------------------------------
  // Reject missing tracking credentials.
  // --------------------------------------------------

  await env.DB.prepare(
    `
      UPDATE bookings
      SET
        tracking_token_hash = NULL,
        tracking_expires_at = NULL,
        version = version + 1,
        updated_at = MAX(updated_at, unixepoch())
      WHERE id = ?
    `,
  )
    .bind(bookingId)
    .run();

  expect((await request('bookings/track', { reference, token })).status).toBe(
    404,
  );

  // Restore valid tracking credentials.

  await env.DB.prepare(
    `
      UPDATE bookings
      SET
        tracking_token_hash = ?,
        tracking_expires_at = ?,
        version = version + 1,
        updated_at = MAX(updated_at, unixepoch())
      WHERE id = ?
    `,
  )
    .bind(storedHash, row!.tracking_expires_at, bookingId)
    .run();

  // Verify tracking works after restoration.

  expect((await request('bookings/track', { reference, token })).status).toBe(
    200,
  );

  // --------------------------------------------------
  // Verify quotation acceptance.
  // --------------------------------------------------

  expect(
    (
      await request(
        'bookings/track',

        {
          reference,
          token,
          action: 'accept',
          quoteId: quote!.id,
        },
      )
    ).status,
  ).toBe(200);

  // Duplicate acceptance must be rejected.

  expect(
    (
      await request(
        'bookings/track',

        {
          reference,
          token,
          action: 'accept',
          quoteId: quote!.id,
        },
      )
    ).status,
  ).toBe(409);

  expect(
    await env.DB.prepare(
      `
        SELECT status
        FROM quotations
        WHERE id = ?
      `,
    )
      .bind(quote!.id)
      .first('status'),
  ).toBe('ACCEPTED');
  const adminBookings = await request('admin/bookings', undefined, c);
  expect(await adminBookings.json()).toMatchObject({
    bookings: expect.arrayContaining([
      expect.objectContaining({
        id: bookingId,
        status: 'QUOTED',
        quote_status: 'ACCEPTED',
        quote_id: quote!.id,
        quote_acceptance_kind: 'CUSTOMER',
        quote_accepted_at: expect.any(Number),
      }),
    ]),
  });
  expect(
    await env.DB.prepare(
      'SELECT count(*) AS n FROM owner_quotation_outbox WHERE quote_id=? AND event=?',
    )
      .bind(quote!.id, 'ACCEPTED')
      .first('n'),
  ).toBe(1);
  await Promise.allSettled(tasks);

  // --------------------------------------------------
  // Custom trips must not receive automatic fixed fare.
  // --------------------------------------------------

  const custom = await request(
    'bookings',

    {
      ...payload,

      token: 'synthetic-custom-trip-token',

      booking: {
        ...draft,
        destination: 'Different tour',
      },
    },

    undefined,

    {
      'Idempotency-Key': crypto.randomUUID(),
    },
  );

  expect(custom.status).toBe(201);

  const customResult = (await custom.json()) as {
    reference: string;
    trackingToken: string;
  };

  expect(
    await env.DB.prepare(
      `
        SELECT status
        FROM bookings
        WHERE public_reference = ?
      `,
    )
      .bind(customResult.reference)
      .first('status'),
  ).toBe('PENDING');

  // Verify custom booking tracking also works.

  expect(
    (
      await request(
        'bookings/track',

        {
          reference: customResult.reference,
          token: customResult.trackingToken,
        },
      )
    ).status,
  ).toBe(200);

  // --------------------------------------------------
  // Verify customer booking recovery.
  // --------------------------------------------------

  expect(
    (
      await request(
        'public/modules',

        {
          action: 'recover',
          reference,
          email: draft.customerEmail,
        },
      )
    ).status,
  ).toBe(200);

  expect(
    await env.DB.prepare(
      `
        SELECT COUNT(*) AS n
        FROM customer_outbox
        WHERE booking_id = ?
          AND event = 'Tracking link requested'
      `,
    )
      .bind(bookingId)
      .first('n'),
  ).toBe(1);

  // --------------------------------------------------
  // Prevent reviews before booking completion.
  // --------------------------------------------------

  expect(
    (
      await request(
        'public/modules',

        {
          action: 'review',
          reference,
          token,
          rating: 5,
          body: 'Fixture review',
          publishConsent: true,
        },
      )
    ).status,
  ).toBe(400);
}, 30000);

// ======================================================
// TEST 6: CONTACT INQUIRIES
// ======================================================

it('accepts valid contact inquiries and rejects invalid email', async () => {
  // Reject invalid email.

  expect(
    (
      await request(
        'public/modules',

        {
          action: 'contact',
          name: 'Fixture Person',
          email: 'bad',
          body: 'Question',
        },
      )
    ).status,
  ).toBe(400);

  // Accept valid inquiry.

  expect(
    (
      await request(
        'public/modules',

        {
          action: 'contact',
          name: 'Fixture Person',
          email: 'person@example.test',
          body: 'Question',
        },
      )
    ).status,
  ).toBe(200);

  // Verify database persistence.

  expect(
    await env.DB.prepare(
      `
        SELECT COUNT(*) AS n
        FROM contact_inquiries
      `,
    ).first('n'),
  ).toBe(1);
}, 30000);

it('attaches additions to the authorized booking, deduplicates retries and allows only owner review', async () => {
  const c = await login();
  await env.DB.prepare(
    'UPDATE business_settings SET configuration_ready=1,public_booking_enabled=1 WHERE id=1',
  ).run();
  await admin(
    {
      action: 'vehicle',
      id: 'fixture-addon-car',
      registrationNumber: 'TESTCAR02',
      title: 'Fixture car',
      manufacturer: 'Toyota',
      model: 'Innova',
      capacity: 6,
      turnaround: 60,
      active: true,
    },
    c,
  );
  const t = now();
  const draft = {
    customerName: 'Synthetic Addon Traveler',
    customerPhone: '+12025550123',
    customerEmail: 'addon@example.test',
    pickup: 'Fixture pickup',
    destination: 'Fixture destination',
    tripType: 'ONE_WAY',
    requestedStart: t + 86400,
    requestedEnd: t + 90000,
    passengers: 2,
    privacyAcknowledgedAt: t,
    privacyPolicyVersion: '2026-12-10',
  };
  const create = async () => {
    const r = await request(
      'bookings',
      { booking: draft, token: 'synthetic-turnstile-token' },
      undefined,
      { 'Idempotency-Key': crypto.randomUUID() },
    );
    expect(r.status).toBe(201);
    return (await r.json()) as { reference: string; trackingToken: string };
  };
  const first = await create();
  const second = await create();
  const id = crypto.randomUUID();
  const payload = {
    reference: first.reference,
    token: first.trackingToken,
    action: 'request-addition',
    requestId: id,
    details: 'Add a temple stop',
  };
  expect((await request('admin/booking-additions')).status).toBe(401);
  expect(
    (
      await request('bookings/track', {
        ...payload,
        reference: second.reference,
      })
    ).status,
  ).toBe(404);
  expect(
    (await request('bookings/track', { ...payload, details: 'x' })).status,
  ).toBe(400);
  expect(
    (
      await request('bookings/track', payload, undefined, {
        Origin: 'https://other.test',
      })
    ).status,
  ).toBe(400);
  const both = await Promise.all([
    request('bookings/track', payload),
    request('bookings/track', payload),
  ]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM booking_additions').first(
      'n',
    ),
  ).toBe(1);
  const row = await env.DB.prepare(
    'SELECT booking_id,id FROM booking_additions',
  ).first<{ booking_id: string; id: string }>();
  expect(row?.id).toBe(id);
  expect(
    (
      await request('bookings/track', {
        ...payload,
        details: 'Different retry details',
      })
    ).status,
  ).toBe(409);
  const other = await request('bookings/track', {
    reference: second.reference,
    token: second.trackingToken,
  });
  expect(await other.json()).toMatchObject({ data: { additions: [] } });
  const owner = await request('admin/booking-additions', undefined, c);
  expect(await owner.json()).toMatchObject({
    additions: [
      {
        id,
        details: payload.details,
        status: 'PENDING',
        public_reference: first.reference,
      },
    ],
  });
  const review = {
    bookingId: row!.booking_id,
    id,
    status: 'REVIEWED',
    response: 'We can discuss this stop before departure.',
  };
  expect((await request('admin/booking-additions', review)).status).toBe(401);
  expect(
    (
      await request('admin/booking-additions', review, c, {
        Origin: 'https://other.test',
      })
    ).status,
  ).toBe(403);
  expect((await request('admin/booking-additions', review, c)).status).toBe(
    200,
  );
  expect((await request('admin/booking-additions', review, c)).status).toBe(
    409,
  );
  const tracked = await request('bookings/track', {
    reference: first.reference,
    token: first.trackingToken,
  });
  expect(await tracked.json()).toMatchObject({
    data: {
      booking: { status: 'PENDING' },
      additions: [{ id, status: 'REVIEWED', owner_response: review.response }],
    },
  });
  expect(
    await env.DB.prepare(
      'SELECT count(*) AS n FROM vehicle_reservations',
    ).first('n'),
  ).toBe(0);
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM quotations').first('n'),
  ).toBe(0);
  await request(
    'admin/actions',
    { action: 'transition', id: row!.booking_id, to: 'CANCELLED' },
    c,
  );
  const denied = await request('bookings/track', {
    ...payload,
    requestId: crypto.randomUUID(),
  });
  expect(denied.status).toBe(409);
  await Promise.allSettled(tasks);
  expect(
    await env.DB.prepare('SELECT mail_attempts FROM booking_additions').first(
      'mail_attempts',
    ),
  ).toBe(1);
  expect(
    await env.DB.prepare('SELECT mail_status FROM booking_additions').first(
      'mail_status',
    ),
  ).toBe('FAILED');
  await env.DB.prepare(
    'UPDATE booking_additions SET mail_due=unixepoch()-1',
  ).run();
  const delivered: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === 'https://oauth2.googleapis.com/token')
        return Response.json({ access_token: 'synthetic-token' });
      if (
        String(input) ===
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
      ) {
        delivered.push(
          Buffer.from(
            JSON.parse(String(init?.body)).raw,
            'base64url',
          ).toString(),
        );
        return Response.json({ id: 'synthetic-mail-id' });
      }
      throw Error('Network disabled');
    }),
  );
  await deliverBookingAdditionNotifications(env);
  await deliverBookingAdditionNotifications(env);
  expect(delivered).toHaveLength(1);
  expect(delivered[0]).toContain('Laadli Travels booking addition request');
  expect(delivered[0]).toContain(first.reference);
  expect(delivered[0]).not.toContain(payload.details);
  expect(delivered[0]).not.toContain(first.trackingToken);
  expect(
    await env.DB.prepare('SELECT mail_status FROM booking_additions').first(
      'mail_status',
    ),
  ).toBe('SENT');
}, 30000);

it('routes a travel film request to the shared photography schedule and both mail recipients', async () => {
  const c = await login();
  const start = now() + 86400;
  const response = await request('public/modules', {
    action: 'photo',
    name: 'Fixture Traveller',
    email: 'film@example.test',
    phone: '+12025550123',
    service: 'Travel film',
    venue: 'Bhimtal',
    start,
    end: start + 7200,
    notes: 'Film the lakeside walk',
  });
  expect(response.status).toBe(200);
  await Promise.allSettled(tasks);
  const inbox = await request('admin/modules', undefined, c);
  expect(await inbox.json()).toMatchObject({
    photos: [
      {
        service: 'Travel film',
        notes: 'Film the lakeside walk',
        status: 'PENDING',
      },
    ],
  });
  expect(
    await env.DB.prepare(
      "SELECT COUNT(DISTINCT recipient_kind) AS n FROM photography_outbox WHERE event='REQUESTED'",
    ).first('n'),
  ).toBe(2);
}, 30000);

it('protects promotions, preserves order and hides disabled or unpublished offers', async () => {
  const path = 'admin/promotions';
  expect((await request(path)).status).toBe(401);
  expect((await request(path, {})).status).toBe(401);
  const cookie = await login();
  const get = async () =>
    (await request('promotions')).json() as Promise<{
      slides: { title: string }[];
    }>;
  const save = async (revision: number, slides: unknown[]) =>
    (await request(path, { revision, slides }, cookie)).status;
  expect((await get()).slides).toEqual([]);
  const a = {
    title: 'Lake',
    image: '/images/bhimtal.webp',
    href: '/routes/bhimtal',
    description: 'Visit the lake',
    cta: 'Explore',
    active: true,
  };
  const b = { ...a, title: 'Film', href: '/travel-films' };
  expect(await save(0, [{ ...a, href: '//example.com' }])).toBe(400);
  expect(await save(0, [{ ...a, image: '/api/v1/admin/bookings' }])).toBe(400);
  expect(await save(0, [a, b])).toBe(200);
  expect(await save(0, [])).toBe(409);
  expect(await save(1, [b, a])).toBe(200);
  expect((await get()).slides.map((s) => s.title)).toEqual(['Film', 'Lake']);
  expect(await save(2, [{ ...b, active: false }, a])).toBe(200);
  expect((await get()).slides.map((s) => s.title)).toEqual(['Lake']);
  await admin(
    {
      action: 'package',
      id: 'fixture-package',
      title: 'Fixture tour',
      description: 'Synthetic tour',
      duration: '4 hours',
      pickup: 'Fixture pickup',
      hours: 4,
      price: 250000,
      advance: 50000,
      auto: true,
      published: true,
    },
    cookie,
  );
  expect(
    await save(3, [{ ...a, href: '/package-details?id=fixture-package' }]),
  ).toBe(200);
  expect((await get()).slides).toHaveLength(1);
  await env.DB.prepare(
    "UPDATE tour_packages SET published=0 WHERE id='fixture-package'",
  ).run();
  expect((await get()).slides).toEqual([]);
  expect(await save(4, [])).toBe(200);
});

it('uses Apps Script for booking readiness, additions and travel film notifications without Gmail credentials', async () => {
  const cookie = await login();
  await env.DB.prepare(
    'UPDATE business_settings SET configuration_ready=1,public_booking_enabled=1 WHERE id=1',
  ).run();
  await admin(
    {
      action: 'vehicle',
      id: 'fixture-relay-car',
      registrationNumber: 'TESTCAR03',
      title: 'Fixture relay car',
      manufacturer: 'Toyota',
      model: 'Innova',
      capacity: 6,
      turnaround: 60,
      active: true,
    },
    cookie,
  );

  const turnstileMock = globalThis.fetch;
  Object.assign(env, {
    MAIL_TRANSPORT: 'apps-script',
    APPS_SCRIPT_MAIL_URL: 'https://script.google.com/macros/s/fixture/exec',
    APPS_SCRIPT_MAIL_SECRET: 'b'.repeat(64),
  });
  delete env.GMAIL_CLIENT_ID;
  delete env.GMAIL_CLIENT_SECRET;
  delete env.GMAIL_REFRESH_TOKEN;
  const mail: Array<{ id: string; to: string; subject: string; text: string }> =
    [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === env.APPS_SCRIPT_MAIL_URL) {
        const payload = JSON.parse(JSON.parse(String(init?.body)).payload);
        mail.push(payload);
        return Response.json({ id: payload.id, status: 'SENT' });
      }
      return turnstileMock(input, init);
    }),
  );
  expect(await (await request('bookings/readiness')).json()).toMatchObject({
    enabled: true,
  });
  const t = now();
  const created = await request(
    'bookings',
    {
      booking: {
        customerName: 'Synthetic Traveler',
        customerPhone: '+12025550123',
        customerEmail: 'relay@example.test',
        pickup: 'Fixture pickup',
        destination: 'Fixture destination',
        tripType: 'ONE_WAY',
        requestedStart: t + 86400,
        requestedEnd: t + 90000,
        passengers: 2,
        privacyAcknowledgedAt: t,
        privacyPolicyVersion: '2026-12-10',
      },
      token: 'synthetic-turnstile-token',
    },
    undefined,
    { 'Idempotency-Key': crypto.randomUUID() },
  );
  expect(created.status).toBe(201);
  const { reference, trackingToken } = (await created.json()) as {
    reference: string;
    trackingToken: string;
  };
  expect(
    (
      await request('bookings/track', {
        reference,
        token: trackingToken,
        action: 'request-addition',
        requestId: crypto.randomUUID(),
        details: 'Synthetic extra stop',
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await request('public/modules', {
        action: 'photo',
        name: 'Fixture Traveler',
        email: 'film@example.test',
        phone: '+12025550123',
        service: 'Travel film',
        venue: 'Bhimtal',
        start: t + 86400,
        end: t + 90000,
        notes: 'Synthetic film',
      })
    ).status,
  ).toBe(200);
  await Promise.allSettled(tasks);
  expect(mail).toHaveLength(5);
  expect(new Set(mail.map((item) => item.id)).size).toBe(5);
  expect(
    mail.filter((item) => item.subject.includes('Travel Films')),
  ).toHaveLength(2);
  const addition = mail.find((item) =>
    item.subject.includes('addition request'),
  );
  expect(addition?.to).toBe('owner@example.test');
  expect(addition?.text).not.toContain('Synthetic extra stop');
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM photography_outbox WHERE status='SENT'",
    ).first('n'),
  ).toBe(2);
  expect(
    await env.DB.prepare('SELECT mail_status FROM booking_additions').first(
      'mail_status',
    ),
  ).toBe('SENT');
  const bookingId = await env.DB.prepare(
    'SELECT id FROM bookings WHERE public_reference=?',
  )
    .bind(reference)
    .first<string>('id');
  expect(bookingId).toBeTruthy();
  async function issue() {
    const r = await request(
      'admin/actions',
      { action: 'quote', id: bookingId, totalPaise: 600000, advancePaise: 0 },
      cookie,
    );
    expect(r.status).toBe(200);
    return (await env.DB.prepare(
      'SELECT id FROM quotations WHERE booking_id=? ORDER BY revision DESC LIMIT 1',
    )
      .bind(bookingId)
      .first<string>('id'))!;
  }
  const declined = await issue();
  expect(
    (
      await request('bookings/track', {
        reference,
        token: trackingToken,
        action: 'decline',
        quoteId: declined,
      })
    ).status,
  ).toBe(200);
  await Promise.allSettled(tasks);
  const accepted = await issue();
  expect(
    (
      await request('bookings/track', {
        reference,
        token: trackingToken,
        action: 'accept',
        quoteId: accepted,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await request('bookings/track', {
        reference,
        token: trackingToken,
        action: 'accept',
        quoteId: accepted,
      })
    ).status,
  ).toBe(409);
  await Promise.allSettled(tasks);
  const quoteAlerts = mail.filter(
    (m) =>
      m.to === 'owner@example.test' &&
      m.subject.includes('Customer') &&
      m.subject.includes('quotation'),
  );
  expect(quoteAlerts).toHaveLength(2);
  expect(quoteAlerts.some((m) => m.subject.includes('declined'))).toBe(true);
  expect(quoteAlerts.some((m) => m.subject.includes('accepted'))).toBe(true);
  for (const m of quoteAlerts) {
    expect(m.text).toContain('https://example.test/admin');
    expect(m.text).toContain(reference);
    expect(m.text).not.toContain(trackingToken);
    expect(m.text).not.toContain('relay@example.test');
  }
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM owner_quotation_outbox WHERE status='SENT'",
    ).first('n'),
  ).toBe(2);
  const car = 'fixture-relay-car';
  await admin(
    {
      action: 'driver',
      id: 'fixture-driver',
      name: 'Fixture Driver',
      phone: '+12025550177',
      active: true,
    },
    cookie,
  );
  await admin(
    {
      action: 'driver',
      id: 'replacement-driver',
      name: 'Replacement Driver',
      phone: '+12025550178',
      active: true,
    },
    cookie,
  );

  const stale = await request(
    'admin/actions',
    {
      action: 'confirm',
      id: bookingId,
      quoteId: declined,
      accepted: true,
      vehicleId: car,
      driverId: 'fixture-driver',
      repositionMinutes: 0,
    },
    cookie,
  );
  expect(stale.status).toBe(409);
  expect(
    (
      await request(
        'admin/actions',
        {
          action: 'confirm',
          id: bookingId,
          quoteId: accepted,
          accepted: false,
          vehicleId: car,
          repositionMinutes: 0,
        },
        cookie,
      )
    ).status,
  ).toBe(409);
  const confirmed = await request(
    'admin/actions',
    {
      action: 'confirm',
      id: bookingId,
      quoteId: accepted,
      accepted: false,
      vehicleId: car,
      driverId: 'fixture-driver',
      repositionMinutes: 0,
    },
    cookie,
  );
  expect(confirmed.status).toBe(200);
  const tracking = await request('bookings/track', {
    reference,
    token: trackingToken,
  });
  expect(tracking.status).toBe(200);
  expect(await tracking.json()).toMatchObject({
    data: {
      booking: {
        vehicle_name: 'Fixture relay car',
        registration_number: 'TESTCAR03',
        driver_name: 'Fixture Driver',
        driver_phone: '+12025550177',
      },
    },
  });
  const invalid = await request('bookings/track', {
    reference,
    token: 'invalid-token',
  });
  expect(invalid.status).not.toBe(200);
  expect(await invalid.text()).not.toContain('+12025550177');
  expect(await (await request('catalog')).text()).not.toContain('TESTCAR03');
  expect(await (await request('catalog')).text()).not.toContain('+12025550177');
  expect((await request('admin/drivers')).status).toBe(401);
  await Promise.allSettled(tasks);
  const confirmation = mail.find(
    (m) =>
      m.to === 'relay@example.test' && m.subject.includes('Booking Confirmed'),
  );
  expect(confirmation?.text).toContain('TESTCAR03');
  expect(confirmation?.text).toContain('Fixture Driver');
  expect(confirmation?.text).toContain('+12025550177');
  const replace = {
    action: 'assign-driver',
    id: bookingId,
    driverId: 'replacement-driver',
  };
  expect((await request('admin/actions', replace, cookie)).status).toBe(200);
  expect((await request('admin/actions', replace, cookie)).status).toBe(200);
  await Promise.allSettled(tasks);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM customer_outbox WHERE booking_id=? AND event='Driver details updated'",
    )
      .bind(bookingId)
      .first('n'),
  ).toBe(1);
  const updated = mail.filter(
    (m) =>
      m.to === 'relay@example.test' &&
      m.subject.includes('Driver Details Updated'),
  );
  expect(updated).toHaveLength(1);
  expect(updated[0]?.text).toContain('+12025550178');

  expect(
    await env.DB.prepare('SELECT status FROM bookings WHERE id=?')
      .bind(bookingId)
      .first('status'),
  ).toBe('CONFIRMED');
  const trip = await env.DB.prepare(
    'SELECT version,requested_start FROM bookings WHERE id=?',
  )
    .bind(bookingId)
    .first<{ version: number; requested_start: number }>();
  expect(trip).toBeTruthy();
  const actor = { category: 'OWNER' as const, id: 'himalayan-owner' };
  await transitionBooking(
    env.DB,
    {
      id: bookingId!,
      expectedVersion: trip!.version,
      to: 'IN_PROGRESS',
      actor,
    },
    trip!.requested_start,
  );
  await transitionBooking(
    env.DB,
    {
      id: bookingId!,
      expectedVersion: trip!.version + 1,
      to: 'COMPLETED',
      actor,
    },
    trip!.requested_start + 120,
  );
  await deliverCustomerNotifications(env);
  const feedback = mail.find(
    (m) =>
      m.to === 'relay@example.test' &&
      m.subject.includes('Thank You for Travelling'),
  );
  expect(feedback).toBeTruthy();
  const review = {
    action: 'review',
    reference,
    token: trackingToken,
    rating: 5,
    body: 'Fixture completed trip',
    publishConsent: true,
  };
  expect(
    (await request('public/modules', { ...review, publishConsent: false }))
      .status,
  ).not.toBe(200);
  expect((await request('public/modules', review)).status).toBe(200);
  expect((await request('public/modules', review)).status).not.toBe(200);
  expect(
    await (
      await request('bookings/track', { reference, token: trackingToken })
    ).json(),
  ).toMatchObject({ data: { reviewStatus: 'SUBMITTED' } });
  expect(await (await request('reviews')).json()).toEqual({ reviews: [] });
  expect(
    (
      await request('admin/modules', {
        action: 'review-publish',
        id: bookingId,
        published: true,
      })
    ).status,
  ).toBe(401);
  await admin(
    { action: 'review-publish', id: bookingId, published: true },
    cookie,
  );
  expect(await (await request('reviews')).json()).toEqual({
    reviews: [{ rating: 5, body: 'Fixture completed trip' }],
  });
  expect(
    await (
      await request('bookings/track', { reference, token: trackingToken })
    ).json(),
  ).toMatchObject({ data: { reviewStatus: 'PUBLISHED' } });
  await admin(
    { action: 'review-publish', id: bookingId, published: false },
    cookie,
  );
  expect(await (await request('reviews')).json()).toEqual({ reviews: [] });
  await Promise.allSettled(tasks);
}, 30000);

it('keeps published vehicle photos separate from the photography portfolio and hides inactive or unpublished images', async () => {
  const c = await login();
  const car = {
    action: 'vehicle',
    id: 'gallery-fixture-car',
    title: 'Fixture gallery car',
    manufacturer: 'Toyota',
    model: 'Innova',
    capacity: 6,
    turnaround: 60,
    active: true,
    registrationNumber: 'TESTGAL01',
  };
  await admin(car, c);
  const album = {
    action: 'CREATE_ALBUM',
    title: 'Fleet cover',
    description: 'Fixture approved AC and luggage space',
    category: 'OTHER',
    vehicleId: car.id,
    vehicleAc: 'AVAILABLE',
    vehicleLuggage: '2 large suitcases',
  };
  expect((await request('admin/portfolio', album)).status).toBe(401);
  expect(
    (await request('admin/portfolio', { ...album, vehicleAc: 'UNVERIFIED' }, c))
      .status,
  ).toBe(400);
  expect(
    (
      await request(
        'admin/portfolio',
        { ...album, vehicleLuggage: 'x'.repeat(121) },
        c,
      )
    ).status,
  ).toBe(400);
  expect(
    (await request('admin/portfolio', { ...album, vehicleId: null }, c)).status,
  ).toBe(400);
  const created = await request('admin/portfolio', album, c);
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  expect((await request('admin/portfolio', album, c)).status).toBe(409);
  const pic = crypto.randomUUID();
  const interior = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO portfolio_photos(id,album_id,imagekit_file_id,imagekit_path,title,alt_text,size_bytes,width,height,status,published) VALUES(?,?,?,?,?,?,?,?,?,'READY',1)",
  )
    .bind(
      pic,
      id,
      'fixture-file',
      '/fixtures/gallery.webp',
      'Exterior',
      'Fixture exterior',
      128,
      100,
      80,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO portfolio_photos(id,album_id,imagekit_file_id,imagekit_path,title,alt_text,size_bytes,width,height,status,published,sort_order) VALUES(?,?,?,?,?,?,?,?,?,'READY',1,1)",
  )
    .bind(
      interior,
      id,
      'fixture-interior-file',
      '/fixtures/interior.webp',
      'Interior',
      'Fixture interior',
      128,
      100,
      80,
    )
    .run();
  const gallery = async () =>
    (await (await request('vehicle-gallery')).json()) as {
      vehicles: {
        id: string;
        description: string | null;
        air_conditioning: string | null;
        luggage_space: string | null;
      }[];
      photos: { id: string; vehicle_id: string; imageUrl: string }[];
    };
  expect((await gallery()).photos).toEqual([]);
  expect((await gallery()).vehicles.find((v) => v.id === car.id)).toMatchObject(
    {
      air_conditioning: null,
      luggage_space: null,
    },
  );
  expect(
    (await gallery()).vehicles.find((v) => v.id === car.id)?.description,
  ).toBeNull();
  expect((await request('portfolio/image/' + pic)).status).toBe(404);
  const publish = {
    action: 'UPDATE_ALBUM',
    id,
    title: album.title,
    description: album.description,
    category: 'OTHER',
    published: true,
    sortOrder: 0,
  };
  expect((await request('admin/portfolio', publish, c)).status).toBe(200);
  const result = await gallery();
  expect(result.vehicles.find((v) => v.id === car.id)?.description).toBe(
    album.description,
  );
  expect(result.vehicles.find((v) => v.id === car.id)).toMatchObject({
    air_conditioning: 'AVAILABLE',
    luggage_space: '2 large suitcases',
  });
  expect(result.photos).toEqual([
    expect.objectContaining({
      id: pic,
      vehicle_id: car.id,
      imageUrl: '/api/v1/portfolio/image/' + pic,
    }),
    expect.objectContaining({
      id: interior,
      vehicle_id: car.id,
      imageUrl: '/api/v1/portfolio/image/' + interior,
    }),
  ]);
  expect(JSON.stringify(result)).not.toContain('TESTGAL01');
  expect(
    (await request('admin/portfolio', { ...publish, vehicleAc: 'invalid' }, c))
      .status,
  ).toBe(400);
  expect(
    (
      await request(
        'admin/portfolio',
        { ...publish, vehicleAc: 'NOT_AVAILABLE', vehicleLuggage: '' },
        c,
      )
    ).status,
  ).toBe(200);
  expect((await gallery()).vehicles.find((v) => v.id === car.id)).toMatchObject(
    {
      air_conditioning: 'NOT_AVAILABLE',
      luggage_space: null,
    },
  );
  expect(
    (
      await request(
        'admin/portfolio',
        { ...publish, vehicleAc: '', vehicleLuggage: '  3 bags  ' },
        c,
      )
    ).status,
  ).toBe(200);
  expect((await gallery()).vehicles.find((v) => v.id === car.id)).toMatchObject(
    {
      air_conditioning: null,
      luggage_space: '3 bags',
    },
  );
  expect(await (await request('portfolio')).text()).not.toContain(pic);
  expect(await (await request('portfolio')).text()).not.toContain(interior);
  expect(
    (await request('admin/portfolio', { ...publish, published: false }, c))
      .status,
  ).toBe(200);
  expect((await gallery()).photos).toEqual([]);
  expect(
    (await gallery()).vehicles.find((v) => v.id === car.id)?.description,
  ).toBeNull();
  expect((await gallery()).vehicles.find((v) => v.id === car.id)).toMatchObject(
    {
      air_conditioning: null,
      luggage_space: null,
    },
  );
  expect((await request('portfolio/image/' + pic)).status).toBe(404);
  expect((await request('admin/portfolio', publish, c)).status).toBe(200);
  await admin({ ...car, active: false }, c);
  expect((await gallery()).vehicles.some((v) => v.id === car.id)).toBe(false);
  expect((await gallery()).photos).toEqual([]);
  expect((await request('portfolio/image/' + pic)).status).toBe(404);
}, 30000);
