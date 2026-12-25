import {
  bookingInputSchema,
  bookingStates,
  canTransition,
  idSchema,
  reasonSchema,
  terminalRetentionAt,
  timestampSchema,
} from '@himalayan/validation/reservation';
import type { BookingState } from '@himalayan/validation/reservation';
import { getPolicy } from './availability';
import { DomainError, readOrWrite, utcNow } from './errors';
import { idempotentWrite } from './idempotency';

type Actor =
  { category: 'OWNER'; id: string } | { category: 'CUSTOMER' | 'SYSTEM' };

export async function createBooking(
  db: D1Database,
  input: unknown,
  key: string,
  now = utcNow(),
  packageId?: string,
) {
  const parsed = bookingInputSchema.safeParse(input);
  if (!parsed.success) throw new DomainError('INVALID_INPUT');
  const b = parsed.data;
  const fingerprint = [
    b.customerName,
    b.customerPhone,
    b.customerEmail ?? null,
    b.pickup,
    b.destination,
    b.tripType,
    b.requestedStart,
    b.requestedEnd,
    b.passengers,
    b.specialRequirements ?? null,
    b.privacyAcknowledgedAt,
    b.privacyPolicyVersion,
  ];
  return idempotentWrite(
    db,
    'BOOKING',
    key,
    packageId ? [...fingerprint, packageId] : fingerprint,
    now,
    async (id) => {
      if (b.requestedStart < now || b.privacyAcknowledgedAt > now)
        throw new DomainError('INVALID_TIME_RANGE');
      const reference =
        'HR-' +
        crypto.randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase();
      const statements = [
        db
          .prepare(
            `
      INSERT INTO bookings (
        id, public_reference, customer_name, customer_phone, customer_email, pickup, destination,
        trip_type, requested_start, requested_end, passengers, special_requirements,
        privacy_acknowledged_at, privacy_policy_version, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(id, reference, ...fingerprint, now, now),
      ];
      if (packageId) {
        // LEFT JOIN yields a NULL title for missing/unpublished/expired packages.
        // NOT NULL rejects the entire booking batch, including the outbox and idempotency claim.
        statements.push(
          db
            .prepare(
              `INSERT INTO package_booking_details
        (booking_id,package_id,title,category,duration,itinerary,listed_price_paise,customized)
        SELECT ?,?,p.title,p.category,p.duration,p.itinerary,p.price_paise,
          CASE WHEN ? IS NOT NULL OR p.pickup<>? OR p.title<>? OR p.hours*3600<>? THEN 1 ELSE 0 END
        FROM (SELECT 1) LEFT JOIN tour_packages p ON p.id=? AND p.published=1
          AND (p.visible_from IS NULL OR p.visible_from<=?) AND (p.visible_until IS NULL OR p.visible_until>?)`,
            )
            .bind(
              id,
              packageId,
              b.specialRequirements ?? null,
              b.pickup,
              b.destination,
              b.requestedEnd - b.requestedStart,
              packageId,
              now,
              now,
            ),
        );
      }
      if (packageId && b.customerEmail && !b.specialRequirements) {
        const quoteId = crypto.randomUUID();
        statements.push(
          db
            .prepare(
              `INSERT INTO quotations(id,booking_id,revision,base_paise,charges_paise,discount_paise,total_paise,advance_paise,expires_at,created_at)
        SELECT ?,?,1,p.price_paise,0,0,p.price_paise,p.advance_paise,?,? FROM tour_packages p
        WHERE p.id=? AND p.published=1 AND EXISTS(SELECT 1 FROM package_booking_details d WHERE d.booking_id=? AND d.customized=0) AND p.auto_quote=1 AND p.price_paise>0 AND p.advance_paise<=p.price_paise AND p.pickup=? AND p.title=? AND p.hours*3600=? AND EXISTS(SELECT 1 FROM owner_accounts WHERE id='himalayan-owner' AND status='ACTIVE')
        AND EXISTS(SELECT 1 FROM vehicles v CROSS JOIN business_settings s WHERE s.id=1 AND v.status='ACTIVE' AND v.capacity_status='VERIFIED' AND v.passenger_capacity>=? AND v.registered_seats=v.passenger_capacity+1 AND NOT EXISTS(SELECT 1 FROM vehicle_reservations r WHERE r.vehicle_id=v.id AND r.status='ACTIVE' AND ((r.occupied_end>? AND r.occupied_start<?+60*coalesce(v.turnaround_minutes,s.default_turnaround_minutes)) OR (r.service_end<=unixepoch() AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=r.booking_id AND b.status='IN_PROGRESS')))))`,
            )
            .bind(
              quoteId,
              id,
              now + 86400,
              now,
              packageId,
              id,
              b.pickup,
              b.destination,
              b.requestedEnd - b.requestedStart,
              b.passengers,
              b.requestedStart,
              b.requestedEnd,
            ),
        );
        statements.push(
          db
            .prepare("UPDATE quotations SET status='ISSUED' WHERE id=?")
            .bind(quoteId),
        );
        statements.push(
          db
            .prepare(
              "UPDATE bookings SET status='QUOTED',version=version+1,updated_at=?,actor_category='OWNER',actor_id='himalayan-owner' WHERE id=? AND EXISTS(SELECT 1 FROM quotations WHERE id=? AND status='ISSUED')",
            )
            .bind(now, id, quoteId),
        );
      }
      return statements;
    },
  );
}

// Owner actor IDs must come from a trusted internal caller. No route calls this in Phase 2.
export async function transitionBooking(
  db: D1Database,
  input: {
    id: string;
    expectedVersion: number;
    to: Exclude<BookingState, 'CONFIRMED'>;
    actor: Actor;
    reason?: string;
  },
  now = utcNow(),
): Promise<void> {
  const reason =
    input.reason === undefined ? null : reasonSchema.safeParse(input.reason);
  if (
    !idSchema.safeParse(input.id).success ||
    !Number.isSafeInteger(input.expectedVersion) ||
    input.expectedVersion < 0 ||
    !timestampSchema.safeParse(now).success ||
    (input.actor.category === 'OWNER' &&
      !idSchema.safeParse(input.actor.id).success) ||
    (reason !== null && !reason.success)
  )
    throw new DomainError('INVALID_INPUT');
  return readOrWrite(async () => {
    const row = await db
      .prepare('SELECT status, version FROM bookings WHERE id = ?')
      .bind(input.id)
      .first<{ status: BookingState; version: number }>();
    if (!row) throw new DomainError('MISSING_RECORD');
    if (row.version !== input.expectedVersion)
      throw new DomainError('CONCURRENCY_CONFLICT');
    if (
      !bookingStates.includes(input.to) ||
      (input.to as BookingState) === 'CONFIRMED' ||
      !canTransition(row.status, input.to)
    )
      throw new DomainError('INVALID_BOOKING_TRANSITION');
    // The trigger repeats the current retention policy check within the UPDATE.
    const terminal =
      input.to === 'COMPLETED' ||
      input.to === 'REJECTED' ||
      input.to === 'CANCELLED' ||
      input.to === 'EXPIRED';
    const retentionAt = terminal
      ? terminalRetentionAt(input.to, now, (await getPolicy(db)).retentionDays)
      : null;
    const updated = await db
      .prepare(
        `
      UPDATE bookings SET status = ?, version = version + 1, updated_at = ?, terminal_at = ?,
        retention_eligible_at = ?, actor_category = ?, actor_id = ?, reason = ?
      WHERE id = ? AND version = ? RETURNING id`,
      )
      .bind(
        input.to,
        now,
        retentionAt === null ? null : now,
        retentionAt,
        input.actor.category,
        input.actor.category === 'OWNER' ? input.actor.id : null,
        reason?.data ?? null,
        input.id,
        input.expectedVersion,
      )
      .first<{ id: string }>();
    if (!updated) throw new DomainError('CONCURRENCY_CONFLICT');
  });
}

export async function listRetentionCandidates(
  db: D1Database,
  now = utcNow(),
  limit = 50,
) {
  if (
    !timestampSchema.safeParse(now).success ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw new DomainError('INVALID_INPUT');
  }
  return readOrWrite(
    async () =>
      (
        await db
          .prepare(
            `
    SELECT id, retention_eligible_at FROM bookings
    WHERE terminal_at IS NOT NULL AND retention_eligible_at <= ?
    ORDER BY retention_eligible_at, id LIMIT ?`,
          )
          .bind(now, limit)
          .all<{ id: string; retention_eligible_at: number }>()
      ).results,
  );
}
