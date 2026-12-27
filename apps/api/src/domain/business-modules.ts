import { parseRegistration, saveDriver, blockDriver } from './driver-details';
import { verifyPublicTurnstile } from './turnstile';
import type { BookingBindings } from './public-booking';

import { trackingToken } from './customer';

import {
  trackingConfigured,
  validateStoredTracking,
  secureEqual,
  type TrackingRecord,
} from './tracking-security';

// ======================================================
// CONSTANTS
// ======================================================

const RATE_LIMIT_WINDOW = 900;
const PUBLIC_REQUEST_LIMIT = 12;
const RECOVERY_COOLDOWN = 900;
const TRACKING_PERIOD = 2592000;
const MAX_REQUEST_SIZE = 16384;

// ======================================================
// INPUT VALIDATION
// ======================================================

const str = (x: unknown, max = 200): string => {
  if (typeof x !== 'string' || !x.trim() || x.length > max) {
    throw Error('Invalid field');
  }

  return x.trim();
};

const num = (x: unknown, min: number, max: number): number => {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < min || x > max) {
    throw Error('Invalid number');
  }

  return x;
};

const email = (x: unknown): string => {
  const s = str(x, 254);

  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s)) {
    throw Error('Invalid email');
  }

  return s;
};

// ======================================================
// SECURE REQUEST BODY PARSING
// ======================================================

export async function moduleInput(
  req: Request,
): Promise<Record<string, unknown>> {
  if (
    req.headers.get('Origin') !== new URL(req.url).origin ||
    !req.headers.get('Content-Type')?.startsWith('application/json')
  ) {
    throw Error('Invalid request');
  }

  const reader = req.body?.getReader();

  if (!reader) {
    throw Error('Invalid request');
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

    if (size > MAX_REQUEST_SIZE) {
      await reader.cancel();

      throw Error('Too large');
    }

    text += decoder.decode(part.value, { stream: true });
  }

  let x: unknown;

  try {
    x = JSON.parse(text + decoder.decode());
  } catch {
    throw Error('Invalid JSON');
  }

  if (!x || typeof x !== 'object' || Array.isArray(x)) {
    throw Error('Invalid request');
  }

  return x as Record<string, unknown>;
}

// ======================================================
// PUBLIC MODULES
// ======================================================

export async function publicModule(env: BookingBindings, req: Request) {
  const x = await moduleInput(req);

  const db = env.DB;

  // ----------------------------------------------------
  // Public request rate limiting
  // ----------------------------------------------------

  const ip = req.headers.get('CF-Connecting-IP') || 'local';

  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(ip),
  );

  const key = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

  const now = Math.floor(Date.now() / 1000);

  const window = Math.floor(now / RATE_LIMIT_WINDOW);

  const limit = await db
    .prepare(
      `
    INSERT INTO public_limits
    VALUES (?, ?, 1)

    ON CONFLICT(key)
    DO UPDATE SET

      count = CASE
        WHEN window = excluded.window
        THEN count + 1
        ELSE 1
      END,

      window = excluded.window

    RETURNING count
  `,
    )
    .bind(key, window)
    .first<number>('count');

  if (!limit || limit > PUBLIC_REQUEST_LIMIT) {
    throw Error('Rate limit');
  }

  if (
    x.action !== 'photo' &&
    x.action !== 'contact' &&
    x.action !== 'recover' &&
    x.action !== 'review'
  )
    throw Error('Unknown action');
  await verifyPublicTurnstile(env, req, x.action, x.turnstileToken);

  // ====================================================
  // 1. SECURE BOOKING RECOVERY
  // ====================================================

  if (x.action === 'recover') {
    const ref = str(x.reference, 40);
    const mail = email(x.email);

    // Generic response prevents booking enumeration.

    if (!trackingConfigured(env) || !/^HR-[A-F0-9]{24}$/.test(ref)) {
      return;
    }

    const booking = await db
      .prepare(
        `
      SELECT
        id,
        created_at,
        requested_end,
        terminal_at,
        retention_eligible_at,
        tracking_token_hash,
        tracking_expires_at

      FROM bookings

      WHERE public_reference = ?
        AND lower(customer_email) = lower(?)
    `,
      )
      .bind(ref, mail)
      .first<
        TrackingRecord & {
          id: string;
        }
      >();

    if (!booking) {
      return;
    }

    const token = await trackingToken(env, ref);

    if (!(await validateStoredTracking(booking, token))) {
      return;
    }

    // Atomic recovery notification insertion.
    // Prevent repeated emails for the same booking.

    await db
      .prepare(
        `
      INSERT INTO customer_outbox (
        id,
        booking_id,
        event,
        status,
        attempts,
        due
      )

      SELECT
        ?,
        b.id,
        'Tracking link requested',
        'PENDING',
        0,
        ?

      FROM bookings b

      WHERE b.id = ?

        AND lower(b.customer_email) = lower(?)

        AND b.tracking_token_hash = ?

        AND b.tracking_expires_at > unixepoch()

        AND COALESCE(
          b.terminal_at,
          b.requested_end
        ) + ? > unixepoch()

        AND (
          b.retention_eligible_at IS NULL
          OR b.retention_eligible_at > unixepoch()
        )

        AND NOT EXISTS (

          SELECT 1

          FROM customer_outbox n

          WHERE n.booking_id = b.id

            AND n.event = 'Tracking link requested'

            AND (
              n.status IN (
                'PENDING',
                'PROCESSING',
                'FAILED'
              )

              OR n.due > unixepoch() - ?
            )
        )
    `,
      )
      .bind(
        crypto.randomUUID(),
        now,
        booking.id,
        mail,
        booking.tracking_token_hash,
        TRACKING_PERIOD,
        RECOVERY_COOLDOWN,
      )
      .run();

    return;
  }

  // ====================================================
  // 2. SECURE CUSTOMER REVIEWS
  // ====================================================

  if (x.action === 'review') {
    const ref = str(x.reference, 40);
    const token = str(x.token, 64);

    if (
      !trackingConfigured(env) ||
      !/^HR-[A-F0-9]{24}$/.test(ref) ||
      !/^[a-f0-9]{64}$/.test(token)
    ) {
      throw Error('Invalid link');
    }

    const expected = await trackingToken(env, ref);

    if (!secureEqual(token, expected)) {
      throw Error('Invalid link');
    }

    const booking = await db
      .prepare(
        `
      SELECT
        id,
        created_at,
        requested_end,
        terminal_at,
        retention_eligible_at,
        tracking_token_hash,
        tracking_expires_at

      FROM bookings

      WHERE public_reference = ?

        AND status = 'COMPLETED'
    `,
      )
      .bind(ref)
      .first<
        TrackingRecord & {
          id: string;
        }
      >();

    if (!booking || !(await validateStoredTracking(booking, token))) {
      throw Error('Not eligible');
    }

    if (x.publishConsent !== true)
      throw Error('Please acknowledge public review moderation.');
    const rating = num(x.rating, 1, 5);

    const body = str(x.body, 1500);

    // Only completed bookings can submit one review.
    // Recheck security conditions during insertion.

    const inserted = await db
      .prepare(
        `
      INSERT INTO customer_reviews (
        booking_id,
        rating,
        body,submitted_at
      )

      SELECT
        id,
        ?,
        ?,unixepoch()

      FROM bookings

      WHERE id = ?

        AND status = 'COMPLETED'

        AND tracking_token_hash = ?

        AND tracking_expires_at > unixepoch()

        AND COALESCE(
          terminal_at,
          requested_end
        ) + ? > unixepoch()

        AND (
          retention_eligible_at IS NULL
          OR retention_eligible_at > unixepoch()
        )

        AND NOT EXISTS (

          SELECT 1

          FROM customer_reviews

          WHERE booking_id = ?
        )

      RETURNING booking_id
    `,
      )
      .bind(
        rating,
        body,
        booking.id,
        booking.tracking_token_hash,
        TRACKING_PERIOD,
        booking.id,
      )
      .first();

    if (!inserted) {
      throw Error('Review unavailable or already submitted');
    }

    return;
  }

  // ====================================================
  // 3. PHOTOGRAPHY BOOKING
  // ====================================================

  if (x.action === 'photo') {
    const start = num(x.start, now, now + 63072000);

    const end = num(x.end, start + 1, start + 604800);

    await db
      .prepare(
        `
      INSERT INTO photo_requests (
        id,
        name,
        email,
        phone,
        service,
        venue,
        start,
        end,
        notes
      )

      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .bind(
        crypto.randomUUID(),
        str(x.name),
        email(x.email),
        str(x.phone, 30),
        str(x.service, 80),
        str(x.venue),
        start,
        end,

        typeof x.notes === 'string' ? x.notes.slice(0, 1000) : '',
      )
      .run();

    return;
  }

  // ====================================================
  // 4. CONTACT INQUIRIES
  // ====================================================

  if (x.action === 'contact') {
    await db
      .prepare(
        `
      INSERT INTO contact_inquiries (
        id,
        name,
        email,
        body
      )

      VALUES (?, ?, ?, ?)
    `,
      )
      .bind(crypto.randomUUID(), str(x.name), email(x.email), str(x.body, 2000))
      .run();

    return;
  }

  throw Error('Unknown action');
}

// ======================================================
// ADMIN MODULES
// ======================================================

export async function adminModule(db: D1Database, x: Record<string, unknown>) {
  const id =
    typeof x.id === 'string' && x.id ? str(x.id, 100) : crypto.randomUUID();

  // ====================================================
  // 5. TOUR PACKAGE MANAGEMENT
  // ====================================================

  if (x.action === 'package') {
    const price = x.price === null ? null : num(x.price, 0, 100000000);

    const advance = num(x.advance ?? 0, 0, price ?? 0);

    const hours = num(x.hours ?? 0, 0, 720);

    const pickup =
      typeof x.pickup === 'string' ? x.pickup.trim().slice(0, 120) : '';

    const category = x.category ?? 'POPULAR';
    if (
      category !== 'POPULAR' &&
      category !== 'SPECIAL' &&
      category !== 'SEASONAL'
    )
      throw Error('Invalid category');
    const optionalText = (value: unknown, max: number) =>
      value == null || value === '' ? '' : str(value, max);
    const images = optionalText(x.imagePaths, 800)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      images.length > 6 ||
      images.some(
        (s) =>
          !/^\/images\/[a-zA-Z0-9/_-]+\.(webp|png|jpe?g)$/.test(s) &&
          !/^\/api\/v1\/portfolio\/image\/[a-zA-Z0-9_-]+$/.test(s),
      )
    )
      throw Error(
        'Use local images or approved published portfolio image paths',
      );
    const from =
      x.visibleFrom == null ? null : num(x.visibleFrom, 0, 253402300799);
    const until =
      x.visibleUntil == null ? null : num(x.visibleUntil, 0, 253402300799);
    if (from !== null && until !== null && until <= from)
      throw Error('Invalid visibility dates');
    const auto = x.auto === true;

    if (auto && (!price || !hours || !pickup)) {
      throw Error('Fixed fare requires pickup, duration and positive price');
    }

    await db
      .prepare(
        `
      INSERT INTO tour_packages (
        id,
        title,
        description,
        duration,
        price_paise,
        published,
        pickup,
        hours,
        auto_quote,
        advance_paise, category, image_paths, itinerary, inclusions, exclusions, before_you_go, season_label, visible_from, visible_until
      )

      VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )

      ON CONFLICT(id)

      DO UPDATE SET

        title = excluded.title,

        description = excluded.description,

        duration = excluded.duration,

        price_paise = excluded.price_paise,

        published = excluded.published,

        pickup = excluded.pickup,

        hours = excluded.hours,

        auto_quote = excluded.auto_quote,

        advance_paise = excluded.advance_paise,
        category=excluded.category, image_paths=excluded.image_paths,
        itinerary=excluded.itinerary, inclusions=excluded.inclusions, exclusions=excluded.exclusions,
        before_you_go=excluded.before_you_go, season_label=excluded.season_label,
        visible_from=excluded.visible_from, visible_until=excluded.visible_until
    `,
      )
      .bind(
        id,
        str(x.title, 120),
        str(x.description, 2000),
        str(x.duration, 100),
        price,
        x.published === true ? 1 : 0,
        pickup,
        hours,
        auto ? 1 : 0,
        advance,
        category,
        images.join('\n'),
        optionalText(x.itinerary, 2000),
        optionalText(x.inclusions, 1000),
        optionalText(x.exclusions, 1000),
        optionalText(x.beforeYouGo, 1000),
        optionalText(x.seasonLabel, 100),
        from,
        until,
      )
      .run();

    return;
  }

  // ====================================================
  // 6. VEHICLE MANAGEMENT
  // ====================================================

  if (x.action === 'driver') return saveDriver(db, x);
  if (x.action === 'driver-block') return blockDriver(db, x);
  if (x.action === 'driver-unblock') {
    await db.prepare('DELETE FROM driver_blocks WHERE id=?').bind(id).run();
    return;
  }
  if (x.action === 'vehicle-identity') {
    const registration = parseRegistration(x.registrationNumber);
    const preferred =
      typeof x.preferredDriverId === 'string' && x.preferredDriverId
        ? x.preferredDriverId
        : null;
    if (
      preferred &&
      !(await db
        .prepare('SELECT id FROM drivers WHERE id=? AND active=1')
        .bind(preferred)
        .first())
    )
      throw Error('Invalid preferred driver');
    const result = await db
      .prepare(
        'UPDATE vehicles SET registration_number=?,preferred_driver_id=?,updated_at=unixepoch() WHERE id=? RETURNING id',
      )
      .bind(registration, preferred, id)
      .first();
    if (!result) throw Error('Vehicle not found');
    return;
  }
  if (x.action === 'vehicle') {
    const capacity = num(x.capacity, 1, 99);

    const status = x.active === true ? 'ACTIVE' : 'INACTIVE';

    const existing = await db
      .prepare(
        `
      SELECT id

      FROM vehicles

      WHERE id = ?
    `,
      )
      .bind(id)
      .first();

    // Update existing vehicle.

    if (existing) {
      const changed = await db
        .prepare(
          `
        UPDATE vehicles

        SET

          display_name = ?,

          manufacturer = ?,

          model = ?,

          registered_seats = ?,

          passenger_capacity = ?,

          capacity_status = 'VERIFIED',

          status = ?,

          turnaround_minutes = ?,

          updated_at = unixepoch()

        WHERE id = ?

          AND NOT EXISTS (

            SELECT 1

            FROM vehicle_reservations

            WHERE vehicle_id = ?

              AND status = 'ACTIVE'

              AND (occupied_end > unixepoch() OR EXISTS (
                SELECT 1 FROM bookings b WHERE b.id=vehicle_reservations.booking_id AND b.status='IN_PROGRESS'
              ))
          )

        RETURNING id
      `,
        )
        .bind(
          str(x.title, 120),
          str(x.manufacturer, 100),
          str(x.model, 100),
          capacity + 1,
          capacity,
          status,
          num(x.turnaround, 0, 10080),
          id,
          id,
        )
        .first();

      if (!changed) {
        throw Error('Active reservations prevent editing');
      }
    } else {
      const registration = parseRegistration(x.registrationNumber);
      const preferred =
        typeof x.preferredDriverId === 'string' && x.preferredDriverId
          ? x.preferredDriverId
          : null;
      if (
        preferred &&
        !(await db
          .prepare('SELECT id FROM drivers WHERE id=? AND active=1')
          .bind(preferred)
          .first())
      )
        throw Error('Invalid preferred driver');
      // Create a new vehicle.

      await db
        .prepare(
          `
        INSERT INTO vehicles (
          id,
          display_name,
          manufacturer,
          model,
          registered_seats,
          passenger_capacity,
          capacity_status,
          status,
          turnaround_minutes,registration_number,preferred_driver_id
        )

        VALUES (
          ?, ?, ?, ?, ?, ?,
          'VERIFIED',
          ?, ?, ?, ?
        )
      `,
        )
        .bind(
          id,
          str(x.title, 120),
          str(x.manufacturer, 100),
          str(x.model, 100),
          capacity + 1,
          capacity,
          status,
          num(x.turnaround, 0, 10080),
          registration,
          preferred,
        )
        .run();
    }

    return;
  }

  // ====================================================
  // 7. PHOTOGRAPHY STATUS MANAGEMENT
  // ====================================================

  if (x.action === 'photo-status') {
    const to = str(x.status);

    const changed = await db
      .prepare(
        `
      UPDATE photo_requests

      SET status = ?

      WHERE id = ?

        AND (

          (
            status = 'PENDING'

            AND ? IN (
              'CONFIRMED',
              'CANCELLED'
            )
          )

          OR

          (
            status = 'CONFIRMED'

            AND ? IN (
              'COMPLETED',
              'CANCELLED'
            )
          )

          OR

          (
            status = 'BLOCKED'

            AND ? = 'CANCELLED'
          )
        )

      RETURNING id
    `,
      )
      .bind(to, id, to, to, to)
      .first();

    if (!changed) {
      throw Error('Invalid transition');
    }

    return;
  }

  // ====================================================
  // 8. PHOTOGRAPHY AVAILABILITY BLOCKING
  // ====================================================

  if (x.action === 'photo-block') {
    const start = num(x.start, 0, 253402300799);

    const end = num(x.end, start + 1, 253402300799);

    await db
      .prepare(
        `
      INSERT INTO photo_requests (
        id,
        name,
        email,
        phone,
        service,
        venue,
        start,
        end,
        status
      )

      VALUES (
        ?,
        'Owner',
        '',
        '',
        'Unavailable',
        '',
        ?,
        ?,
        'BLOCKED'
      )
    `,
      )
      .bind(id, start, end)
      .run();

    return;
  }

  // ====================================================
  // 9. CUSTOMER REVIEW MODERATION
  // ====================================================

  if (x.action === 'review-publish') {
    await db
      .prepare(
        `
      UPDATE customer_reviews

      SET published = ?

      WHERE booking_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id=customer_reviews.booking_id AND status='COMPLETED')
    `,
      )
      .bind(x.published === true ? 1 : 0, id)
      .run();

    return;
  }

  throw Error('Unknown action');
}
