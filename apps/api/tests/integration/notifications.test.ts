import {
  beforeEach,
  afterEach,
  expect,
  it,
  vi
} from 'vitest';

import {
  migrate,
  newLocalDatabase
} from './local-d1';

import {
  createBooking
} from '../../src/domain/bookings';

import {
  trackingToken
} from '../../src/domain/customer';

import {
  hashTrackingToken
} from '../../src/domain/tracking-security';

import {
  deliverNotifications,
  deliverCustomerNotifications,
  type MailBindings
} from '../../src/domain/notifications';

// ======================================================
// TEST CONFIGURATION
// ======================================================

let platform: Awaited<
  ReturnType<typeof newLocalDatabase>
>;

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
  async (
    input: RequestInfo | URL,
    init?: RequestInit
  ) => {

    const url = String(input);

    if (
      url ===
      'https://oauth2.googleapis.com/token'
    ) {

      expect(String(init?.body))
        .toContain('grant_type=refresh_token');

      return new Response(
        JSON.stringify({
          access_token: 'fixture-access'
        }),
        {
          status: oauthStatus
        }
      );
    }

    if (
      url ===
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
    ) {

      expect(
        new Headers(init?.headers)
          .get('Authorization')
      ).toBe('Bearer fixture-access');

      const raw = JSON.parse(
        String(init?.body)
      ).raw;

      messages.push(
        Buffer.from(
          raw,
          'base64url'
        ).toString('utf8')
      );

      return new Response(
        JSON.stringify({
          id: 'fixture-message'
        }),
        {
          status: gmailStatus
        }
      );
    }

    throw new Error(
      'Unexpected network request'
    );
  }
);

// ======================================================
// DATABASE HELPERS
// ======================================================

const owner = () =>

  env.DB.prepare(`
    SELECT
      status,
      attempt_count,
      next_attempt_at,
      error_category
    FROM notification_outbox
  `)
    .first<{
      status: string;
      attempt_count: number;
      next_attempt_at: number;
      error_category: string | null;
    }>();

const customer = () =>

  env.DB.prepare(`
    SELECT
      status,
      attempts,
      due
    FROM customer_outbox
    WHERE booking_id = ?
      AND event = 'Booking received'
  `)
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
    `)
  ]);
};

// ======================================================
// DELIVERY HELPERS
// ======================================================

const deliver = () =>

  Promise.all([
    deliverNotifications(env),
    deliverCustomerNotifications(env)
  ]);

function customerMessage(): string {

  const message = messages.find(
    m => m.includes(
      'To: traveler@example.test'
    )
  );

  expect(message).toBeDefined();

  return message!;
}

// ======================================================
// TRACKING FIXTURE HELPERS
// ======================================================

async function removeTracking() {

  await env.DB.prepare(`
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
  `)
    .bind(bookingId)
    .run();
}

async function queueRecovery(): Promise<string> {

  const id = crypto.randomUUID();

  await env.DB.prepare(`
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
  `)
    .bind(
      id,
      bookingId,
      now()
    )
    .run();

  return id;
}

async function recoveryStatus(id: string) {

  return env.DB.prepare(`
    SELECT
      status,
      attempts

    FROM customer_outbox

    WHERE id = ?
  `)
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

    GMAIL_CLIENT_ID:
      'fixture-client',

    GMAIL_CLIENT_SECRET:
      'fixture-secret',

    GMAIL_REFRESH_TOKEN:
      'fixture-refresh',

    OWNER_NOTIFICATION_EMAIL:
      'owner@example.test',

    CUSTOMER_TRACKING_SECRET:
      'a'.repeat(64),

    CUSTOMER_SITE_URL:
      'https://example.test'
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
    privacyPolicyVersion: '2026-12-10'
  };

  // Create isolated synthetic booking.

  const saved = await createBooking(
    env.DB,
    draft,
    crypto.randomUUID(),
    t
  );

  bookingId = saved.id;

  // Retrieve the public booking reference.

  const row = await env.DB.prepare(`
    SELECT public_reference

    FROM bookings

    WHERE id = ?
  `)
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

  token = await trackingToken(
    env,
    reference
  );

  storedHash = await hashTrackingToken(
    token
  );

  await env.DB.prepare(`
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
  `)
    .bind(
      storedHash,
      draft.requestedEnd + TRACKING_PERIOD,
      bookingId
    )
    .run();

  // Initialize Gmail mock state.

  oauthStatus = 200;

  gmailStatus = 200;

  messages = [];

  mockFetch.mockClear();

  vi.stubGlobal(
    'fetch',
    mockFetch
  );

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

it(
  'delivers both queues and protects owner email privacy',

  async () => {

    await deliver();

    expect(await owner()).toMatchObject({
      status: 'SENT',
      attempt_count: 1
    });

    expect(await customer()).toMatchObject({
      status: 'SENT',
      attempts: 1
    });

    expect(messages).toHaveLength(2);

    const ownerMessage = messages.find(
      m => m.includes(
        'To: owner@example.test'
      )
    )!;

    expect(ownerMessage).toBeDefined();

    expect(ownerMessage)
      .not.toContain('Synthetic Traveler');

    expect(ownerMessage)
      .not.toContain('traveler@example.test');

    expect(ownerMessage)
      .not.toContain('+12025550123');

    expect(ownerMessage)
      .not.toContain(token);

    expect(ownerMessage)
      .not.toContain(storedHash);

    const message = customerMessage();

    expect(message).toContain(
      'https://example.test/booking/track#'
    );

    expect(message).toContain(
      `reference=${reference}`
    );

    expect(message).toContain(
      `token=${token}`
    );

    expect(message)
      .not.toContain(storedHash);

  }
);

// ======================================================
// TEST 2: OAUTH FAILURE RETRY
// ======================================================

it(
  'schedules retry after OAuth failure',

  async () => {

    oauthStatus = 401;

    const t = now();

    await deliver();

    expect(messages).toHaveLength(0);

    expect(await owner()).toMatchObject({
      status: 'FAILED',
      attempt_count: 1,
      error_category: 'PROVIDER'
    });

    expect(await customer()).toMatchObject({
      status: 'FAILED',
      attempts: 1
    });

    expect(
      (await owner())!.next_attempt_at
    ).toBeGreaterThanOrEqual(t + 120);

    expect(
      (await customer())!.due
    ).toBeGreaterThanOrEqual(t + 120);

  }
);

// ======================================================
// TEST 3: GMAIL FAILURE RECOVERY
// ======================================================

it(
  'recovers from Gmail API failure when retry becomes due',

  async () => {

    gmailStatus = 503;

    await deliver();

    expect(await owner()).toMatchObject({
      status: 'FAILED'
    });

    expect(await customer()).toMatchObject({
      status: 'FAILED'
    });

    gmailStatus = 200;

    await due();

    await deliver();

    expect(await owner()).toMatchObject({
      status: 'SENT',
      attempt_count: 2
    });

    expect(await customer()).toMatchObject({
      status: 'SENT',
      attempts: 2
    });

  }
);

// ======================================================
// TEST 4: RETRY SCHEDULING
// ======================================================

it(
  'skips retry before due time',

  async () => {

    oauthStatus = 503;

    await deliver();

    mockFetch.mockClear();

    await deliver();

    expect(mockFetch)
      .not.toHaveBeenCalled();

    expect(await customer()).toMatchObject({
      attempts: 1
    });

    expect(await owner()).toMatchObject({
      attempt_count: 1
    });

  }
);

// ======================================================
// TEST 5: DEAD LETTER AFTER FIVE FAILURES
// ======================================================

it(
  'dead letters after five failed attempts',

  async () => {

    oauthStatus = 503;

    for (let i = 0; i < 5; i++) {

      await due();

      await deliver();
    }

    expect(await owner()).toMatchObject({
      status: 'DEAD_LETTER',
      attempt_count: 5
    });

    expect(await customer()).toMatchObject({
      status: 'DEAD_LETTER',
      attempts: 5
    });

    mockFetch.mockClear();

    await due();

    await deliver();

    expect(mockFetch)
      .not.toHaveBeenCalled();

  }
);

// ======================================================
// TEST 6: DO NOT RESEND SENT NOTIFICATIONS
// ======================================================

it(
  'does not resend completed notifications',

  async () => {

    await deliver();

    mockFetch.mockClear();

    await deliver();

    expect(mockFetch)
      .not.toHaveBeenCalled();

  }
);

// ======================================================
// TEST 7: CONCURRENT DELIVERY PROTECTION
// ======================================================

it(
  'prevents simultaneous claims of the same notification',

  async () => {

    await Promise.all([
      deliver(),
      deliver(),
      deliver()
    ]);

    expect(messages).toHaveLength(2);

    expect(await owner()).toMatchObject({
      status: 'SENT',
      attempt_count: 1
    });

    expect(await customer()).toMatchObject({
      status: 'SENT',
      attempts: 1
    });

  }
);

// ======================================================
// TEST 8: MISSING GMAIL CREDENTIALS
// ======================================================

it(
  'skips delivery with missing credentials',

  async () => {

    delete env.GMAIL_REFRESH_TOKEN;

    await deliver();

    expect(mockFetch)
      .not.toHaveBeenCalled();

    expect(await owner()).toMatchObject({
      status: 'PENDING',
      attempt_count: 0
    });

    expect(await customer()).toMatchObject({
      status: 'PENDING',
      attempts: 0
    });

  }
);

// ======================================================
// TEST 9: INVALID OWNER EMAIL
// ======================================================

it(
  'rejects invalid owner recipient configuration',

  async () => {

    env.OWNER_NOTIFICATION_EMAIL =
      'invalid';

    await deliverNotifications(env);

    expect(mockFetch)
      .not.toHaveBeenCalled();

    expect(await owner()).toMatchObject({
      status: 'PENDING',
      attempt_count: 0
    });

  }
);

// ======================================================
// TEST 10: INSECURE CUSTOMER WEBSITE
// ======================================================

it(
  'skips insecure customer tracking site',

  async () => {

    env.CUSTOMER_SITE_URL =
      'http://example.test';

    await deliverCustomerNotifications(env);

    expect(mockFetch)
      .not.toHaveBeenCalled();

    expect(await customer()).toMatchObject({
      status: 'PENDING',
      attempts: 0
    });

  }
);

// ======================================================
// NEW SECURITY TESTS
// ======================================================

// ======================================================
// TEST 11: MISSING TRACKING HASH
// ======================================================

it(
  'does not include private links when tracking credentials are missing',

  async () => {

    await removeTracking();

    await deliverCustomerNotifications(env);

    expect(await customer()).toMatchObject({
      status: 'SENT',
      attempts: 1
    });

    expect(messages).toHaveLength(1);

    const message = customerMessage();

    expect(message).toContain(
      'Private tracking access is unavailable'
    );

    expect(message).not.toContain(
      '/booking/track#'
    );

    expect(message).not.toContain(token);

  }
);

// ======================================================
// TEST 12: MISMATCHED TRACKING HASH
// ======================================================

it(
  'does not include private links when stored tracking hash is invalid',

  async () => {

    await env.DB.prepare(`
      UPDATE bookings

      SET
        tracking_token_hash = ?,

        version = version + 1,

        updated_at = MAX(
          updated_at,
          unixepoch()
        )

      WHERE id = ?
    `)
      .bind(
        'b'.repeat(64),
        bookingId
      )
      .run();

    await deliverCustomerNotifications(env);

    expect(await customer()).toMatchObject({
      status: 'SENT',
      attempts: 1
    });

    const message = customerMessage();

    expect(message).toContain(
      'Private tracking access is unavailable'
    );

    expect(message).not.toContain(
      '/booking/track#'
    );

    expect(message).not.toContain(token);

  }
);

// ======================================================
// TEST 13: EXPIRED TRACKING CREDENTIALS
// ======================================================

it(
  'does not distribute expired tracking credentials',

  async () => {

    // Advance application time beyond the
    // tracking validity period without changing
    // the system clock or production database.

    const future =
      Date.now() +
      40 * 24 * 60 * 60 * 1000;

    const clock = vi.spyOn(
      Date,
      'now'
    ).mockReturnValue(future);

    try {

      await deliverCustomerNotifications(env);

      expect(await customer()).toMatchObject({
        status: 'SENT',
        attempts: 1
      });

      const message = customerMessage();

      expect(message).toContain(
        'Private tracking access is unavailable'
      );

      expect(message).not.toContain(
        '/booking/track#'
      );

      expect(message).not.toContain(token);

    } finally {

      clock.mockRestore();
    }

  }
);

// ======================================================
// TEST 14: INVALID RECOVERY LINK SUPPRESSION
// ======================================================

it(
  'dead letters recovery emails when tracking credentials are invalid',

  async () => {

    // Deliver original booking notification.

    await deliverCustomerNotifications(env);

    messages.length = 0;

    mockFetch.mockClear();

    // Remove tracking credentials.

    await removeTracking();

    const recoveryId = await queueRecovery();

    await deliverCustomerNotifications(env);

    expect(
      await recoveryStatus(recoveryId)
    ).toMatchObject({
      status: 'DEAD_LETTER',
      attempts: 1
    });

    expect(messages).toHaveLength(0);

    expect(mockFetch)
      .not.toHaveBeenCalled();

  }
);

// ======================================================
// TEST 15: VALID RECOVERY EMAIL
// ======================================================

it(
  'delivers recovery emails containing valid private tracking links',

  async () => {

    await deliverCustomerNotifications(env);

    messages.length = 0;

    mockFetch.mockClear();

    const recoveryId = await queueRecovery();

    await deliverCustomerNotifications(env);

    expect(
      await recoveryStatus(recoveryId)
    ).toMatchObject({
      status: 'SENT',
      attempts: 1
    });

    expect(messages).toHaveLength(1);

    const message = customerMessage();

    expect(message).toContain(
      'Tracking link requested'
    );

    expect(message).toContain(
      'https://example.test/booking/track#'
    );

    expect(message).toContain(
      `reference=${reference}`
    );

    expect(message).toContain(
      `token=${token}`
    );

    expect(message).not.toContain(
      storedHash
    );

  }
);

// ======================================================
// TEST 16: INVALID WEBSITE URL CONFIGURATION
// ======================================================

it(
  'rejects malformed and unsafe customer website URLs',

  async () => {

    const invalidUrls = [

      'not-a-valid-url',

      'ftp://example.test',

      'http://example.test',

      'https://user:password@example.test',

      'https://example.test/?query=value',

      'https://example.test/#fragment'

    ];

    for (const url of invalidUrls) {

      env.CUSTOMER_SITE_URL = url;

      await deliverCustomerNotifications(env);

      expect(mockFetch)
        .not.toHaveBeenCalled();

      expect(await customer()).toMatchObject({
        status: 'PENDING',
        attempts: 0
      });
    }

  }
);