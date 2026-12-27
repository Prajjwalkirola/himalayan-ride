import {
  bookingAdditions,
  canRequestAddition,
  requestBookingAddition,
} from './booking-additions';
import {
  trackingConfigured,
  validateStoredTracking,
  secureEqual,
  type TrackingRecord,
} from './tracking-security';

import type { MailBindings } from './notifications';

interface CustomerBooking extends TrackingRecord {
  id: string;
  public_reference: string;
  status: string;
  pickup: string;
  destination: string;
  requested_start: number;
  passengers: number;
}

// Generate the original HMAC tracking token.
export async function trackingToken(
  env: MailBindings,
  reference: string,
): Promise<string> {
  const secret = env.CUSTOMER_TRACKING_SECRET;

  if (!secret || !trackingConfigured(env)) {
    throw new Error('Tracking not configured');
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    {
      name: 'HMAC',
      hash: 'SHA-256',
    },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode('tracking:v1:' + reference),
  );

  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

// Handle customer tracking and quotation actions.
export async function customerRequest(env: MailBindings, request: Request) {
  // 1. Verify tracking configuration.

  if (!trackingConfigured(env)) {
    return {
      status: 503 as const,
      error: 'Tracking unavailable',
    };
  }

  // 2. Validate request origin and content type.

  if (
    request.headers.get('Origin') !== new URL(request.url).origin ||
    !request.headers.get('Content-Type')?.startsWith('application/json')
  ) {
    return {
      status: 400 as const,
      error: 'Invalid request',
    };
  }

  // 3. Read request with a strict size limit.

  const reader = request.body?.getReader();

  if (!reader) {
    return {
      status: 400 as const,
      error: 'Invalid request',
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

    if (size > 2048) {
      await reader.cancel();

      return {
        status: 400 as const,
        error: 'Invalid request',
      };
    }

    text += decoder.decode(part.value, { stream: true });
  }

  text += decoder.decode();

  // 4. Parse JSON safely.

  let input;

  try {
    input = JSON.parse(text);
  } catch {
    return {
      status: 400 as const,
      error: 'Invalid request',
    };
  }

  // 5. Validate reference and token format.

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    typeof input.reference !== 'string' ||
    !/^HR-[A-F0-9]{24}$/.test(input.reference) ||
    typeof input.token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.token)
  ) {
    return {
      status: 404 as const,
      error: 'Invalid or expired link',
    };
  }

  // 6. Verify original HMAC signature.

  const expected = await trackingToken(env, input.reference);

  if (!secureEqual(expected, input.token)) {
    return {
      status: 404 as const,
      error: 'Invalid or expired link',
    };
  }

  const now = Math.floor(Date.now() / 1000);

  // 7. Retrieve booking and security metadata.

  const booking = await env.DB.prepare(
    `
    SELECT
      id,
      public_reference,
      status,
      pickup,
      destination,
      requested_start,
      requested_end,
      passengers,
      created_at,
      terminal_at,
      retention_eligible_at,
      tracking_token_hash,
      tracking_expires_at
    FROM bookings
    WHERE public_reference = ?
      AND tracking_token_hash IS NOT NULL
      AND tracking_expires_at > ?
      AND (
        retention_eligible_at IS NULL
        OR retention_eligible_at > ?
      )
  `,
  )
    .bind(input.reference, now, now)
    .first<CustomerBooking>();

  // 8. Verify stored token hash and lifecycle expiry.

  if (!booking || !(await validateStoredTracking(booking, input.token, now))) {
    return {
      status: 404 as const,
      error: 'Invalid or expired link',
    };
  }

  // Additions are requests against this booking, never automatic changes to its fare or occupancy.
  let additionQueued = false;
  if (input.action === 'request-addition') {
    const result = await requestBookingAddition(
      env.DB,
      booking.id,
      booking.tracking_token_hash!,
      input,
    );
    if ('error' in result) return result;
    additionQueued = result.queued;
  }

  // 9. Process quotation acceptance or decline.
  let quotationResponseQueued = false;

  if (input.action === 'accept' || input.action === 'decline') {
    if (
      typeof input.quoteId !== 'string' ||
      input.quoteId.length === 0 ||
      input.quoteId.length > 100
    ) {
      return {
        status: 400 as const,
        error: 'Invalid quotation',
      };
    }

    const accept = input.action === 'accept';

    const changed = await env.DB.prepare(
      `
      UPDATE quotations
      SET
        status = ?,
        accepted_at = ?,
        acceptance_kind = ?
      WHERE id = ?
        AND booking_id = ?
        AND status = 'ISSUED'
        AND expires_at > unixepoch()
        AND revision = (
          SELECT MAX(revision)
          FROM quotations
          WHERE booking_id = ?
        )
        AND EXISTS (
          SELECT 1
          FROM bookings
          WHERE id = ?
            AND status = 'QUOTED'
            AND tracking_token_hash = ?
            AND tracking_expires_at > unixepoch()
            AND (
              COALESCE(terminal_at, requested_end)
              + 2592000
            ) > unixepoch()
            AND (
              retention_eligible_at IS NULL
              OR retention_eligible_at > unixepoch()
            )
        )
      RETURNING id
    `,
    )
      .bind(
        accept ? 'ACCEPTED' : 'DECLINED',
        accept ? now : null,
        accept ? 'CUSTOMER' : null,
        input.quoteId,
        booking.id,
        booking.id,
        booking.id,
        booking.tracking_token_hash,
      )
      .first();

    if (!changed) {
      return {
        status: 409 as const,
        error: 'Quotation no longer available. Refresh the page.',
      };
    }
    quotationResponseQueued = true;
  }

  // 10. Retrieve the latest quotation.

  const quote = await env.DB.prepare(
    `
    SELECT
      id,
      status,
      total_paise,
      advance_paise,
      expires_at
    FROM quotations
    WHERE booking_id = ?
    ORDER BY revision DESC
    LIMIT 1
  `,
  )
    .bind(booking.id)
    .first();

  // 11. Retrieve offline payment history.

  const payments = await env.DB.prepare(
    `
    SELECT
      kind,
      amount_paise,
      method,
      recorded_at
    FROM offline_payment_records
    WHERE booking_id = ?
    ORDER BY recorded_at DESC
  `,
  )
    .bind(booking.id)
    .all();

  // 12. Explicitly whitelist public booking fields.
  // Never expose internal security metadata.

  const schedule = await env.DB.prepare(
    'SELECT scheduled_end,actual_completion FROM vehicle_schedule WHERE booking_id=?',
  )
    .bind(booking.id)
    .first<{ scheduled_end: number; actual_completion: number | null }>();
  const assignment = await env.DB.prepare(
    `
    SELECT v.display_name AS vehicle_name,
      coalesce(d.registration_number, CASE WHEN b.status IN ('CONFIRMED','IN_PROGRESS') THEN v.registration_number END) AS registration_number,
      CASE WHEN b.status IN ('CONFIRMED','IN_PROGRESS') THEN d.driver_name END AS driver_name,
      CASE WHEN b.status IN ('CONFIRMED','IN_PROGRESS') THEN d.driver_phone END AS driver_phone
    FROM bookings b JOIN vehicles v ON v.id=b.vehicle_id
    LEFT JOIN booking_driver_details d ON d.booking_id=b.id
    WHERE b.id=? AND b.status IN ('CONFIRMED','IN_PROGRESS','COMPLETED')
      AND b.tracking_token_hash=? AND b.tracking_expires_at>unixepoch()
      AND (b.retention_eligible_at IS NULL OR b.retention_eligible_at>unixepoch())
  `,
  )
    .bind(booking.id, booking.tracking_token_hash)
    .first<{
      vehicle_name: string;
      registration_number: string | null;
      driver_name: string | null;
      driver_phone: string | null;
    }>();
  const publicBooking = {
    public_reference: booking.public_reference,
    status: booking.status,
    pickup: booking.pickup,
    destination: booking.destination,
    requested_start: booking.requested_start,
    requested_end: booking.requested_end,
    scheduled_end: schedule?.scheduled_end ?? booking.requested_end,
    actual_completion: schedule?.actual_completion ?? null,
    passengers: booking.passengers,
    vehicle_name: assignment?.vehicle_name ?? null,
    registration_number: assignment?.registration_number ?? null,
    driver_name: assignment?.driver_name ?? null,
    driver_phone: assignment?.driver_phone ?? null,
  };

  const review =
    booking.status === 'COMPLETED'
      ? await env.DB.prepare(
          'SELECT published FROM customer_reviews WHERE booking_id=?',
        )
          .bind(booking.id)
          .first<{ published: number }>()
      : null;
  const additions = await bookingAdditions(env.DB, booking.id);
  return {
    status: 200 as const,
    additionQueued,
    quotationResponseQueued,
    data: {
      booking: publicBooking,
      quote,
      payments: payments.results,
      additions,
      reviewStatus: review
        ? review.published === 1
          ? 'PUBLISHED'
          : 'SUBMITTED'
        : 'NOT_SUBMITTED',
      canRequestAddition: canRequestAddition(
        booking.status,
        booking.requested_start,
        additions.length,
        now,
      ),
    },
  };
}
