import { trackingToken } from './customer';

import {
  trackingConfigured,
  hashTrackingToken,
  validateStoredTracking,
  type TrackingRecord
} from './tracking-security';

import {
  bookingInputSchema,
  idempotencyKeySchema
} from '@himalayan/validation/reservation';

import { createBooking } from './bookings';
import { getPolicy } from './availability';
import type { MailBindings } from './notifications';

export type BookingBindings = MailBindings & {
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_HOSTNAME?: string;
  OWNER_ACCESS_TOKEN?: string;
};

const TEST_TURNSTILE_SECRET =
  '1x0000000000000000000000000000000AA';

const TRACKING_PERIOD = 30 * 24 * 60 * 60;

// ======================================================
// 1. Booking readiness
// ======================================================

export async function bookingReady(
  env: BookingBindings
): Promise<boolean> {

  // Tracking must be configured before accepting bookings.
  if (!trackingConfigured(env)) {
    return false;
  }

  if (
    !env.TURNSTILE_SECRET_KEY ||
    !env.TURNSTILE_HOSTNAME ||
    !env.GMAIL_CLIENT_ID ||
    !env.GMAIL_CLIENT_SECRET ||
    !env.GMAIL_REFRESH_TOKEN ||
    !env.OWNER_NOTIFICATION_EMAIL
  ) {
    return false;
  }

  if (
    !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(
      env.OWNER_NOTIFICATION_EMAIL
    )
  ) {
    return false;
  }

  const policy = await getPolicy(env.DB);

  const owner = await env.DB.prepare(`
    SELECT id
    FROM owner_accounts
    WHERE id = 'himalayan-owner'
      AND status = 'ACTIVE'
      AND password_hash LIKE 'pbkdf2-sha256:%'
  `).first();

  return Boolean(
    owner &&
    policy.publicBookingEnabled &&
    policy.configurationReady
  );
}

// ======================================================
// 2. Public booking submission
// ======================================================

export async function submitBooking(
  env: BookingBindings,
  request: Request
) {

  // Check business and security configuration.

  if (!await bookingReady(env)) {
    return {
      status: 503 as const,
      error: 'Booking requests are not enabled.'
    };
  }

  // Validate request origin and content type.

  if (
    request.headers.get('Origin') !==
      new URL(request.url).origin ||
    !request.headers
      .get('Content-Type')
      ?.startsWith('application/json')
  ) {
    return {
      status: 400 as const,
      error: 'Invalid request.'
    };
  }

  // Validate idempotency key.

  const key = idempotencyKeySchema.safeParse(
    request.headers.get('Idempotency-Key')
  );

  if (!key.success) {
    return {
      status: 400 as const,
      error: 'Invalid request key.'
    };
  }

  // Read request body with size protection.

  const reader = request.body?.getReader();

  if (!reader) {
    return {
      status: 400 as const,
      error: 'Missing request.'
    };
  }

  let size = 0;
  let text = '';

  const decoder = new TextDecoder();

  while (true) {

    const part = await reader.read();

    if (part.done) {
      break;
    }

    size += part.value.byteLength;

    if (size > 8192) {

      await reader.cancel();

      return {
        status: 400 as const,
        error: 'Request too large.'
      };
    }

    text += decoder.decode(
      part.value,
      { stream: true }
    );
  }

  text += decoder.decode();

  // Parse request JSON.

  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch {
    return {
      status: 400 as const,
      error: 'Invalid JSON.'
    };
  }

  // Validate request structure.

  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    !('token' in raw) ||
    !('booking' in raw) ||
    typeof raw.token !== 'string' ||
    raw.token.length > 2048 ||
    !raw.token
  ) {
    return {
      status: 400 as const,
      error: 'Verification required.'
    };
  }

  // Validate booking information.

  const booking = bookingInputSchema.safeParse(
    raw.booking
  );

  if (
    !booking.success ||
    booking.data.privacyPolicyVersion !==
      '2026-12-10'
  ) {
    return {
      status: 400 as const,
      error: 'Check your trip and contact details.'
    };
  }

  // ====================================================
  // 3. Cloudflare Turnstile verification
  // ====================================================

  const requestHostname =
    new URL(request.url).hostname;

  const allowedHosts = (env.TURNSTILE_HOSTNAME ?? '')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean);

  const localHosts = ['localhost', '127.0.0.1'];

  const isTestSecret =
    env.TURNSTILE_SECRET_KEY === TEST_TURNSTILE_SECRET;

  const isLocalTesting =
    isTestSecret &&
    localHosts.includes(requestHostname) &&
    allowedHosts.some(host => localHosts.includes(host));

  if (
    !env.TURNSTILE_SECRET_KEY ||
    allowedHosts.length === 0 ||
    (isTestSecret && !isLocalTesting) ||
    (!isTestSecret && !allowedHosts.includes(requestHostname))
  ) {
    return {
      status: 503 as const,
      error: 'Verification unavailable.'
    };
  }

  let result: {
    success: boolean;
    hostname?: string;
    action?: string;
  };

  try {
    const verified = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: new URLSearchParams({
          secret: env.TURNSTILE_SECRET_KEY!,
          response: raw.token
        }),
        signal: AbortSignal.timeout(10000)
      }
    );

    if (!verified.ok) {
      return {
        status: 503 as const,
        error: 'Verification unavailable.'
      };
    }

    result = await verified.json<{
      success: boolean;
      hostname?: string;
      action?: string;
    }>();

  } catch {
    return {
      status: 503 as const,
      error: 'Verification unavailable.'
    };
  }

  const validVerification =
    result?.success === true &&
    (
      isLocalTesting
        ? result.hostname === 'example.com'
        : result.hostname === requestHostname &&
          result.action === 'booking'
    );

  if (!validVerification) {
    return {
      status: 400 as const,
      error: 'Verification failed. Try again.'
    };
  }

  // ====================================================
  // 4. Vehicle capacity validation
  // ====================================================

  const capacity = await env.DB.prepare(`
    SELECT MAX(passenger_capacity) AS capacity
    FROM vehicles
    WHERE status = 'ACTIVE'
      AND capacity_status = 'VERIFIED'
  `).first<number>('capacity');

  if (
    !capacity ||
    booking.data.passengers > capacity
  ) {
    return {
      status: 400 as const,
      error:
        'Passenger capacity is unavailable for this request.'
    };
  }

  // ====================================================
  // 5. Package selection
  // ====================================================

  if ('packageId' in raw && raw.packageId !== undefined &&
      (typeof raw.packageId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(raw.packageId))) {
    return { status: 400 as const, error: 'Invalid tour package.' };
  }
  const packageId =
    'packageId' in raw &&
    typeof raw.packageId === 'string' &&
    raw.packageId.length <= 100
      ? raw.packageId
      : undefined;

  // ====================================================
  // 6. Create booking
  // ====================================================

  const saved = await createBooking(
    env.DB,
    booking.data,
    key.data,
    undefined,
    packageId
  );

  const reference = await env.DB.prepare(`
    SELECT public_reference
    FROM bookings
    WHERE id = ?
  `)
    .bind(saved.id)
    .first<string>('public_reference');

  if (!reference) {
    throw new Error('Booking reference unavailable');
  }

  // ====================================================
  // 7. Generate tracking credentials
  // ====================================================

  const token = await trackingToken(
    env,
    reference
  );

  const hash = await hashTrackingToken(token);

  // Initialize credentials only if they do not exist.
  // Preserve existing credentials during idempotent retries.
  // Increment version to satisfy booking_update_guard.

  await env.DB.prepare(`
    UPDATE bookings
    SET
      tracking_token_hash = ?,
      tracking_expires_at = MIN(
        COALESCE(terminal_at, requested_end) + ?,
        COALESCE(retention_eligible_at, 253402300799),
        253402300799
      ),
      version = version + 1,
      updated_at = MAX(updated_at, unixepoch())
    WHERE id = ?
      AND tracking_token_hash IS NULL
      AND tracking_expires_at IS NULL
  `)
    .bind(
      hash,
      TRACKING_PERIOD,
      saved.id
    )
    .run();

  // ====================================================
  // 8. Verify stored credentials before returning
  // ====================================================

  const tracking = await env.DB.prepare(`
    SELECT
      created_at,
      requested_end,
      terminal_at,
      retention_eligible_at,
      tracking_token_hash,
      tracking_expires_at
    FROM bookings
    WHERE id = ?
  `)
    .bind(saved.id)
    .first<TrackingRecord>();

  if (
    !tracking ||
    !await validateStoredTracking(tracking, token)
  ) {
    return {
      status: 409 as const,
      error:
        'Tracking access is unavailable. Contact Laadli Travels for assistance.'
    };
  }

  // ====================================================
  // 9. Return customer tracking credentials
  // ====================================================

  return {
    status: 201 as const,
    reference,
    trackingToken: token
  };
}