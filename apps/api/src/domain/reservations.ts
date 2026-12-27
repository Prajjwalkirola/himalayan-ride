import {
  idSchema,
  intervalSchema,
  ownerApprovalSchema,
  timestampSchema,
} from '@himalayan/validation/reservation';
import { planTrip } from './availability';
import { type DriverDetails } from './driver-details';
import { DomainError, readOrWrite, utcNow } from './errors';
import { idempotentWrite } from './idempotency';

type BookingKind = 'WEBSITE' | 'PHONE' | 'WHATSAPP';
type Category = BookingKind | 'MAINTENANCE' | 'OWNER_BLOCK';
type Reservation = {
  id: string;
  vehicleId: string;
  ownerId: string;
  category: Category;
  start: number;
  serviceEnd: number;
  occupiedEnd: number;
  passengers: number | null;
  repositionMinutes: number;
  turnaroundMinutes: number;
  bookingId: string | null;
  bookingVersion: number | null;
  quotationId: string | null;
};

function insertReservation(
  db: D1Database,
  r: Reservation,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `
    INSERT INTO vehicle_reservations (id, vehicle_id, owner_id, category, occupied_start, service_end,
      occupied_end, passengers, reposition_minutes, turnaround_minutes, booking_id, booking_version,
      quotation_id, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      r.id,
      r.vehicleId,
      r.ownerId,
      r.category,
      r.start,
      r.serviceEnd,
      r.occupiedEnd,
      r.passengers,
      r.repositionMinutes,
      r.turnaroundMinutes,
      r.bookingId,
      r.bookingVersion,
      r.quotationId,
      now,
    );
}

function validOwner(ownerId: string): void {
  if (!ownerApprovalSchema.safeParse({ ownerId }).success)
    throw new DomainError('INVALID_OWNER');
}

export async function confirmBooking(
  db: D1Database,
  input: {
    bookingId: string;
    expectedVersion: number;
    quotationId: string;
    vehicleId: string;
    ownerId: string;
    repositionMinutes: number | null;
    category?: BookingKind;
    driver?: DriverDetails;
  },
  key: string,
  now = utcNow(),
) {
  validOwner(input.ownerId);
  const category = input.category ?? 'WEBSITE';
  const driver = input.driver ?? null;
  if (
    ![input.bookingId, input.quotationId, input.vehicleId].every(
      (id) => idSchema.safeParse(id).success,
    ) ||
    !Number.isSafeInteger(input.expectedVersion) ||
    input.expectedVersion < 0 ||
    !['WEBSITE', 'PHONE', 'WHATSAPP'].includes(category)
  )
    throw new DomainError('INVALID_INPUT');
  if (input.repositionMinutes === null)
    throw new DomainError('REPOSITIONING_REQUIRED');
  return idempotentWrite(
    db,
    'CONFIRMATION',
    key,
    [
      input.bookingId,
      input.expectedVersion,
      input.quotationId,
      input.vehicleId,
      input.ownerId,
      input.repositionMinutes,
      category,
      ...(driver
        ? [driver.id, driver.name, driver.phone, driver.registration_number]
        : []),
    ],
    now,
    async (id) => {
      // Read only the fields required to calculate the proposed interval. The insert trigger
      // checks the version, current vehicle policy, quote and conflict inside the write.
      const booking = await db
        .prepare(
          'SELECT requested_start, requested_end, passengers FROM bookings WHERE id = ?',
        )
        .bind(input.bookingId)
        .first<{
          requested_start: number;
          requested_end: number;
          passengers: number;
        }>();
      if (!booking) throw new DomainError('MISSING_RECORD');
      if (booking.requested_start < now)
        throw new DomainError('INVALID_TIME_RANGE');
      const trip = {
        vehicleId: input.vehicleId,
        start: booking.requested_start,
        serviceEnd: booking.requested_end,
        passengers: booking.passengers,
        repositionMinutes: input.repositionMinutes,
      };
      const plan = await planTrip(db, trip);
      return [
        insertReservation(
          db,
          {
            ...trip,
            ...plan,
            id,
            category,
            ownerId: input.ownerId,
            bookingId: input.bookingId,
            bookingVersion: input.expectedVersion,
            quotationId: input.quotationId,
          },
          now,
        ),
        ...(driver
          ? [
              db
                .prepare(
                  'INSERT INTO booking_driver_details(booking_id,driver_id,driver_name,driver_phone,registration_number) VALUES (?,?,?,?,?)',
                )
                .bind(
                  input.bookingId,
                  driver.id,
                  driver.name,
                  driver.phone,
                  driver.registration_number,
                ),
            ]
          : []),
      ];
    },
  );
}

type StandaloneOccupancy = {
  ownerId: string;
  vehicleId: string;
  start: number;
  serviceEnd: number;
} & (
  | {
      category: 'PHONE' | 'WHATSAPP';
      passengers: number;
      repositionMinutes: number | null;
    }
  | { category: 'MAINTENANCE' | 'OWNER_BLOCK' }
);

export async function reserveStandalone(
  db: D1Database,
  input: StandaloneOccupancy,
  now = utcNow(),
): Promise<string> {
  validOwner(input.ownerId);
  if (!idSchema.safeParse(input.vehicleId).success)
    throw new DomainError('INVALID_INPUT');
  if (
    !intervalSchema.safeParse({ start: input.start, end: input.serviceEnd })
      .success
  ) {
    throw new DomainError('INVALID_TIME_RANGE');
  }
  const trip = input.category === 'PHONE' || input.category === 'WHATSAPP';
  const plan = trip
    ? await planTrip(db, input)
    : {
        occupiedEnd: input.serviceEnd,
        repositionMinutes: 0,
        turnaroundMinutes: 0,
      };
  const id = crypto.randomUUID();
  await readOrWrite(() =>
    insertReservation(
      db,
      {
        ...input,
        ...plan,
        id,
        passengers: trip ? input.passengers : null,
        bookingId: null,
        bookingVersion: null,
        quotationId: null,
      },
      now,
    ).run(),
  );
  return id;
}

// An extension is a scheduling operation only. No original booking dates or
// monetary records are changed. The database rejects overlap within this write.
export async function extendBooking(
  db: D1Database,
  input: {
    bookingId: string;
    ownerId: string;
    expectedEnd: number;
    newEnd: number;
  },
  now = utcNow(),
) {
  validOwner(input.ownerId);
  if (
    !idSchema.safeParse(input.bookingId).success ||
    !timestampSchema.safeParse(input.expectedEnd).success ||
    !timestampSchema.safeParse(input.newEnd).success ||
    input.newEnd <= Math.max(input.expectedEnd, now)
  ) {
    throw new DomainError('INVALID_TIME_RANGE');
  }
  return readOrWrite(async () => {
    const updated = await db
      .prepare(
        `
      UPDATE vehicle_reservations
      SET service_end=?, occupied_end=?+60*(turnaround_minutes+reposition_minutes)
      WHERE booking_id=? AND service_end=? AND status='ACTIVE'
        AND EXISTS (SELECT 1 FROM bookings b WHERE b.id=booking_id
          AND b.status IN ('CONFIRMED','IN_PROGRESS'))
        AND EXISTS (SELECT 1 FROM owner_accounts WHERE id=? AND status='ACTIVE')
      RETURNING id
    `,
      )
      .bind(
        input.newEnd,
        input.newEnd,
        input.bookingId,
        input.expectedEnd,
        input.ownerId,
      )
      .first<{ id: string }>();
    if (!updated) throw new DomainError('CONCURRENCY_CONFLICT');
    return updated.id;
  });
}
