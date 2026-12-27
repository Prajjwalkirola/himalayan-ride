import { idSchema, intervalSchema } from '@himalayan/validation/reservation';
import { DomainError, readOrWrite, utcNow } from './errors';

export function parseRegistration(value: unknown): string {
  if (typeof value !== 'string') throw new DomainError('REGISTRATION_REQUIRED');
  const registration = value.trim().toUpperCase().replace(/[ -]/g, '');
  if (!/^[A-Z0-9]{5,16}$/.test(registration))
    throw new DomainError('REGISTRATION_REQUIRED');
  return registration;
}

export function parseDriverDetails(name: unknown, phone: unknown) {
  if (typeof name !== 'string' || typeof phone !== 'string')
    throw new DomainError('INVALID_INPUT');
  const cleanedName = name.trim();
  let cleanedPhone = phone.trim().replace(/[ -]/g, '');
  if (/^[6-9]\d{9}$/.test(cleanedPhone)) cleanedPhone = '+91' + cleanedPhone;
  if (
    cleanedName.length < 2 ||
    cleanedName.length > 80 ||
    Array.from(name).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    ) ||
    !/^\+[1-9]\d{7,14}$/.test(cleanedPhone)
  )
    throw new DomainError('INVALID_INPUT');
  return { name: cleanedName, phone: cleanedPhone };
}

export async function saveDriver(db: D1Database, x: Record<string, unknown>) {
  const id = x.id ?? crypto.randomUUID();
  if (!idSchema.safeParse(id).success || typeof x.active !== 'boolean')
    throw new DomainError('INVALID_INPUT');
  const { name, phone } = parseDriverDetails(x.name, x.phone);
  await readOrWrite(() =>
    db
      .prepare(
        'INSERT INTO drivers(id,name,phone,active) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,phone=excluded.phone,active=excluded.active',
      )
      .bind(id, name, phone, x.active ? 1 : 0)
      .run(),
  );
}

export async function driverAssignment(
  db: D1Database,
  driverId: unknown,
  vehicleId: string,
) {
  if (!idSchema.safeParse(driverId).success)
    throw new DomainError('DRIVER_UNAVAILABLE');
  const d = await db
    .prepare(
      'SELECT d.id,d.name,d.phone,v.registration_number FROM drivers d CROSS JOIN vehicles v WHERE d.id=? AND d.active=1 AND v.id=?',
    )
    .bind(driverId, vehicleId)
    .first<{
      id: string;
      name: string;
      phone: string;
      registration_number: string | null;
    }>();
  if (!d) throw new DomainError('DRIVER_UNAVAILABLE');
  if (!d.registration_number) throw new DomainError('REGISTRATION_REQUIRED');
  return { ...d, registration_number: d.registration_number };
}
export type DriverDetails = Awaited<ReturnType<typeof driverAssignment>>;

export async function updateDriverDetails(
  db: D1Database,
  bookingId: string,
  driverId: unknown,
) {
  const row = await db
    .prepare(
      "SELECT vehicle_id FROM bookings WHERE id=? AND status IN ('CONFIRMED','IN_PROGRESS')",
    )
    .bind(bookingId)
    .first<{ vehicle_id: string }>();
  if (!row) throw new DomainError('INVALID_BOOKING_TRANSITION');
  const d = await driverAssignment(db, driverId, row.vehicle_id);
  return readOrWrite(() =>
    db
      .prepare(
        `
    INSERT INTO booking_driver_details(booking_id,driver_id,driver_name,driver_phone,registration_number,notify_customer)
    VALUES (?,?,?,?,?,1)
    ON CONFLICT(booking_id) DO UPDATE SET driver_id=excluded.driver_id,driver_name=excluded.driver_name,driver_phone=excluded.driver_phone,
      registration_number=excluded.registration_number,updated_at=unixepoch(),notify_customer=1
    WHERE booking_driver_details.driver_id<>excluded.driver_id OR booking_driver_details.driver_name<>excluded.driver_name
    OR booking_driver_details.driver_phone<>excluded.driver_phone OR booking_driver_details.registration_number<>excluded.registration_number
  `,
      )
      .bind(bookingId, d.id, d.name, d.phone, d.registration_number)
      .run(),
  );
}

export async function driverAvailability(
  db: D1Database,
  start: number,
  end: number,
  bookingId: string,
) {
  const result = await db
    .prepare(
      `
    SELECT d.id,d.name,d.phone,d.active,
      CASE WHEN d.active=0 THEN 'INACTIVE' WHEN EXISTS(
        SELECT 1 FROM driver_schedule s WHERE s.driver_id=d.id AND (s.booking_id IS NULL OR s.booking_id<>?)
        AND ((s.start<? AND s.end>?) OR (s.booking_status='IN_PROGRESS' AND s.service_end<=unixepoch()))
      ) THEN 'UNAVAILABLE' ELSE 'AVAILABLE' END AS status
    FROM drivers d ORDER BY d.name,d.id
  `,
    )
    .bind(bookingId, end, start)
    .all();
  return result.results;
}

export async function driverCalendar(db: D1Database) {
  const now = utcNow();
  const [drivers, schedule] = await db.batch([
    db.prepare('SELECT * FROM drivers ORDER BY name,id'),
    db
      .prepare(
        `SELECT s.*,v.display_name AS vehicle_name,v.registration_number, (SELECT id FROM driver_blocks z WHERE z.driver_id=s.driver_id AND z.start=s.start AND z.end=s.end AND s.booking_status='BLOCKED') AS block_id FROM driver_schedule s
      LEFT JOIN vehicles v ON v.id=s.vehicle_id
      WHERE s.end>? OR s.booking_status='IN_PROGRESS' ORDER BY s.start`,
      )
      .bind(now),
  ]);
  return {
    drivers: drivers?.results ?? [],
    schedule: schedule?.results ?? [],
    asOf: now,
  };
}

export async function blockDriver(db: D1Database, x: Record<string, unknown>) {
  if (
    !idSchema.safeParse(x.driverId).success ||
    !intervalSchema.safeParse({ start: x.start, end: x.end }).success ||
    Number(x.end) <= utcNow()
  )
    throw new DomainError('INVALID_INPUT');
  return readOrWrite(() =>
    db
      .prepare(
        'INSERT INTO driver_blocks(id,driver_id,start,end) VALUES(?,?,?,?)',
      )
      .bind(crypto.randomUUID(), x.driverId, x.start, x.end)
      .run(),
  );
}
