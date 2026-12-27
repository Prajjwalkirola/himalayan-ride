import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkAvailability,
  checkFleetAvailability,
  getPolicy,
  getPublicVehicle,
  validateCapacity,
} from '../../src/domain/availability';
import {
  createBooking,
  listRetentionCandidates,
  transitionBooking,
} from '../../src/domain/bookings';
import {
  driverAssignment,
  driverAvailability,
  blockDriver,
} from '../../src/domain/driver-details';
import { utcNow } from '../../src/domain/errors';
import { getFleetCalendar } from '../../src/domain/fleet-calendar';
import { getAssignmentAvailability } from '../../src/domain/assignment-availability';
import app from '../../src/index';
import {
  getOfflineAdvanceStatus,
  recordOfflinePayment,
} from '../../src/domain/offline-payments';
import {
  acceptQuotation,
  createQuotation,
  issueQuotation,
} from '../../src/domain/quotations';
import {
  confirmBooking,
  reserveStandalone,
  extendBooking,
} from '../../src/domain/reservations';
import { migrate, newLocalDatabase } from './local-d1';

let platform: Awaited<ReturnType<typeof newLocalDatabase>>;
let db: D1Database;
const now = utcNow();
// 09:00 IST on a future day, independent of the clock time at test startup.
const start = (Math.floor(now / 86400) + 7) * 86400 + 12600;
const end = start + 10800;
const returns = end + 3600;
const ownerId = 'test-owner';
const activeOwner = { category: 'OWNER', id: ownerId } as const;
const quote = {
  basePaise: 100_000,
  chargesPaise: 3_000,
  discountPaise: 1_000,
  totalPaise: 102_000,
  advancePaise: 20_000,
};
const operationKey = () => crypto.randomUUID();

beforeAll(async () => {
  platform = await newLocalDatabase();
  db = platform.env.DB;
  await migrate(db);
}, 30_000);

afterAll(async () => {
  await platform?.dispose();
});

async function count(
  table:
    'vehicle_reservations' | 'booking_status_history' | 'notification_outbox',
  bookingId: string,
) {
  return db
    .prepare(`SELECT count(*) AS n FROM ${table} WHERE booking_id=?`)
    .bind(bookingId)
    .first<number>('n');
}

async function useFixture() {
  await db.batch([
    db.prepare('UPDATE business_settings SET configuration_ready=1 WHERE id=1'),
    db
      .prepare(
        'INSERT INTO owner_accounts (id,login_identifier,status,external_identity) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING',
      )
      .bind(ownerId, 'owner@example.test', 'ACTIVE', 'test:owner'),
  ]);
  const id = 'vehicle-' + crypto.randomUUID();
  await db
    .prepare(
      `
    INSERT INTO vehicles (id, display_name, model, manufacturer, registered_seats, passenger_capacity, capacity_status,status)
    VALUES (?,?,?,?,?,?,?,?)`,
    )
    .bind(
      id,
      'Fixture vehicle',
      'Fixture model',
      'Synthetic',
      5,
      4,
      'VERIFIED',
      'ACTIVE',
    )
    .run();
  await db
    .prepare('UPDATE vehicles SET registration_number=? WHERE id=?')
    .bind(
      id
        .replace(/[^a-f0-9]/gi, '')
        .slice(-16)
        .toUpperCase(),
      id,
    )
    .run();
  return { vehicleId: id, ownerId };
}

function draft(passengers = 4) {
  return {
    customerName: 'Synthetic Traveler',
    customerPhone: '+12025550123',
    customerEmail: 'traveler@example.test',
    pickup: 'Test pickup',
    destination: 'Test destination',
    tripType: 'ONE_WAY',
    requestedStart: start,
    requestedEnd: end,
    passengers,
    privacyAcknowledgedAt: now,
    privacyPolicyVersion: 'test-1',
  };
}

async function quotedBooking(
  options: { expiresAt?: number; accepted?: boolean; passengers?: number } = {},
) {
  const booking = await createBooking(
    db,
    draft(options.passengers),
    operationKey(),
    now,
  );
  const quotationId = await createQuotation(
    db,
    booking.id,
    1,
    options.expiresAt ?? now + 7200,
    quote,
  );
  await issueQuotation(db, quotationId);
  await transitionBooking(db, {
    id: booking.id,
    expectedVersion: 0,
    to: 'QUOTED',
    actor: activeOwner,
  });
  if (options.accepted !== false) {
    await acceptQuotation(db, quotationId, {
      kind: 'OWNER',
      ownerId,
      reason: 'Synthetic acceptance',
    });
  }
  return { bookingId: booking.id, quotationId, expectedVersion: 1 };
}

function block(
  vehicleId: string,
  occupiedStart: number,
  serviceEnd: number,
  category: 'OWNER_BLOCK' | 'MAINTENANCE' = 'OWNER_BLOCK',
) {
  return reserveStandalone(db, {
    vehicleId,
    ownerId,
    start: occupiedStart,
    serviceEnd,
    category,
  });
}

function rawBlock(
  vehicleId: string,
  occupiedStart: number,
  serviceEnd: number,
) {
  return db
    .prepare(
      `
    INSERT INTO vehicle_reservations (id,vehicle_id,category,occupied_start,service_end,occupied_end,
      reposition_minutes,turnaround_minutes,owner_id) VALUES (?,?,'OWNER_BLOCK',?,?,?,0,0,?)`,
    )
    .bind(
      crypto.randomUUID(),
      vehicleId,
      occupiedStart,
      serviceEnd,
      serviceEnd,
      ownerId,
    );
}

async function expectUnconfirmed(bookingId: string) {
  expect(
    await db
      .prepare('SELECT status FROM bookings WHERE id=?')
      .bind(bookingId)
      .first('status'),
  ).toBe('QUOTED');
  expect(await count('vehicle_reservations', bookingId)).toBe(0);
  expect(await count('booking_status_history', bookingId)).toBe(2);
  expect(await count('notification_outbox', bookingId)).toBe(1);
}

it('migrates a fresh local D1 database with safe defaults and no fleet or owner records', async () => {
  expect(await getPolicy(db)).toMatchObject({
    defaultTurnaroundMinutes: 60,
    retentionDays: 365,
    publicBookingEnabled: false,
    configurationReady: false,
  });
  expect(
    await db.prepare('SELECT count(*) AS n FROM vehicles').first('n'),
  ).toBe(0);
  expect(
    await db.prepare('SELECT count(*) AS n FROM owner_accounts').first('n'),
  ).toBe(0);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual(
    [],
  );
});

it('rejects unsupported states, money, invalid intervals, missing fields, duplicates and broken foreign keys', async () => {
  const { vehicleId } = await useFixture();
  const { bookingId } = await quotedBooking();
  const invalid = [
    db.prepare('UPDATE business_settings SET default_turnaround_minutes = -1'),
    db.prepare("UPDATE business_settings SET timezone = 'UTC'"),
    db
      .prepare("UPDATE vehicles SET status='UNKNOWN' WHERE id=?")
      .bind(vehicleId),
    db
      .prepare('UPDATE vehicles SET registered_seats = 6 WHERE id=?')
      .bind(vehicleId),
    db
      .prepare(
        "INSERT INTO vehicles (id,display_name,model) VALUES (?, 'Duplicate', 'Duplicate')",
      )
      .bind(vehicleId),
    db.prepare(
      "INSERT INTO vehicles (id,model) VALUES ('missing-name','Fixture')",
    ),
    db
      .prepare(
        'UPDATE bookings SET passengers = 0, version=version+1 WHERE id=?',
      )
      .bind(bookingId),
    db
      .prepare(
        "UPDATE bookings SET status = 'MISSING', version=version+1 WHERE id=?",
      )
      .bind(bookingId),
    db
      .prepare(
        'UPDATE bookings SET requested_end=requested_start, version=version+1 WHERE id=?',
      )
      .bind(bookingId),
    db
      .prepare(
        "INSERT INTO quotations (id,booking_id,revision,base_paise,charges_paise,discount_paise,total_paise,expires_at) VALUES ('negative',?,2,-1,0,0,-1,?)",
      )
      .bind(bookingId, now + 7200),
    rawBlock('missing-vehicle', start, end),
    rawBlock(vehicleId, start, start),
  ];
  for (const statement of invalid)
    await expect(statement.run()).rejects.toThrow();
});

it('enforces verified limits and never exports unverified capacity or private columns', async () => {
  const { vehicleId } = await useFixture();
  const trip = {
    vehicleId,
    start,
    serviceEnd: end,
    passengers: 4,
    repositionMinutes: 0,
  };
  expect(() =>
    validateCapacity(
      {
        status: 'ACTIVE',
        capacityStatus: 'VERIFIED',
        passengerCapacity: 4,
        registeredSeats: 5,
        manufacturer: 'Synthetic',
      },
      4,
    ),
  ).not.toThrow();
  expect(await checkAvailability(db, trip)).toEqual({
    status: 'AVAILABLE_FOR_REQUEST',
    occupiedEnd: returns,
  });
  expect(await checkAvailability(db, { ...trip, passengers: 5 })).toEqual({
    status: 'CAPACITY_EXCEEDED',
  });
  expect(await checkAvailability(db, { ...trip, passengers: 0 })).toEqual({
    status: 'INVALID_PASSENGERS',
  });
  expect(await checkAvailability(db, { ...trip, serviceEnd: start })).toEqual({
    status: 'INVALID_TIME_RANGE',
  });
  expect(
    await checkAvailability(db, { ...trip, repositionMinutes: null }),
  ).toEqual({ status: 'REPOSITIONING_REQUIRED' });
  const confirmation = {
    ...(await quotedBooking()),
    vehicleId,
    ownerId,
    repositionMinutes: 0,
  };
  await db
    .prepare("UPDATE vehicles SET capacity_status='UNVERIFIED' WHERE id=?")
    .bind(vehicleId)
    .run();
  expect(await getPublicVehicle(db, vehicleId)).toEqual({
    id: vehicleId,
    displayName: 'Fixture vehicle',
    manufacturer: 'Synthetic',
    model: 'Fixture model',
    modelYear: null,
    description: null,
    passengerCapacity: null,
  });
  await expect(
    confirmBooking(db, confirmation, operationKey()),
  ).rejects.toMatchObject({ code: 'CAPACITY_UNCONFIRMED' });
  await db
    .prepare(
      "UPDATE vehicles SET capacity_status='UNKNOWN',passenger_capacity=NULL,registered_seats=NULL WHERE id=?",
    )
    .bind(vehicleId)
    .run();
  await expect(
    confirmBooking(db, confirmation, operationKey()),
  ).rejects.toMatchObject({ code: 'CAPACITY_UNCONFIRMED' });
  await db
    .prepare(
      "UPDATE vehicles SET capacity_status='VERIFIED',passenger_capacity=4,registered_seats=5,status='INACTIVE' WHERE id=?",
    )
    .bind(vehicleId)
    .run();
  await expect(
    confirmBooking(db, confirmation, operationKey()),
  ).rejects.toMatchObject({ code: 'INVALID_CONFIGURATION' });
  await expectUnconfirmed(confirmation.bookingId);
});

it('uses the occupancy end index and enforces containment, identical intervals and exact boundary exclusion', async () => {
  const { vehicleId } = await useFixture();
  const confirmation = {
    ...(await quotedBooking()),
    vehicleId,
    ownerId,
    repositionMinutes: 0,
  };
  const reservation = await confirmBooking(db, confirmation, operationKey());
  expect(
    await db
      .prepare(
        'SELECT occupied_start,service_end,occupied_end,turnaround_minutes FROM vehicle_reservations WHERE id=?',
      )
      .bind(reservation.id)
      .first(),
  ).toEqual({
    occupied_start: start,
    service_end: end,
    occupied_end: returns,
    turnaround_minutes: 60,
  });
  for (const [a, b] of [
    [end + 1800, returns + 1],
    [start + 1, end],
    [start - 1, returns + 1],
    [start, returns],
  ] as const) {
    await expect(rawBlock(vehicleId, a, b).run()).rejects.toThrow(
      'HR_RESERVATION_CONFLICT',
    );
  }
  await expect(
    rawBlock(vehicleId, returns, returns + 3600).run(),
  ).resolves.toBeDefined();
  await expect(
    rawBlock((await useFixture()).vehicleId, start, returns).run(),
  ).resolves.toBeDefined();
  const plan = await db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT id FROM vehicle_reservations WHERE vehicle_id=? AND status='ACTIVE' AND occupied_end > ? AND occupied_start < ? LIMIT 1",
    )
    .bind(vehicleId, start, returns)
    .all();
  expect(JSON.stringify(plan.results)).toContain('vehicle_active_occupancy');
});

it.each(['MAINTENANCE', 'OWNER_BLOCK', 'PHONE', 'WHATSAPP'] as const)(
  'blocks a website confirmation against %s occupancy',
  async (category) => {
    const fixture = await useFixture();
    const occupied = { ...fixture, start, serviceEnd: end };
    if (category === 'PHONE' || category === 'WHATSAPP') {
      await reserveStandalone(db, {
        ...occupied,
        category,
        passengers: 2,
        repositionMinutes: 0,
      });
    } else {
      await reserveStandalone(db, { ...occupied, category });
    }
    const input = {
      ...(await quotedBooking()),
      ...fixture,
      repositionMinutes: 0,
    };
    await expect(
      confirmBooking(db, input, operationKey()),
    ).rejects.toMatchObject({ code: 'RESERVATION_CONFLICT' });
    await expectUnconfirmed(input.bookingId);
  },
);

it('enforces interval updates, reassignment, activation and released occupancy at the SQL boundary', async () => {
  const first = await useFixture();
  const second = await useFixture();
  await block(first.vehicleId, start, returns);
  const moving = await block(first.vehicleId, returns, returns + 3600);
  await expect(
    db
      .prepare('UPDATE vehicle_reservations SET occupied_start=? WHERE id=?')
      .bind(end, moving)
      .run(),
  ).rejects.toThrow('HR_RESERVATION_CONFLICT');
  const moved = await block(second.vehicleId, start, end);
  await expect(
    db
      .prepare('UPDATE vehicle_reservations SET vehicle_id=? WHERE id=?')
      .bind(first.vehicleId, moved)
      .run(),
  ).rejects.toThrow('HR_RESERVATION_CONFLICT');
  await db
    .prepare(
      "UPDATE vehicle_reservations SET status='RELEASED',released_at=? WHERE id=?",
    )
    .bind(utcNow(), moved)
    .run();
  await block(second.vehicleId, start, end);
  await expect(
    db
      .prepare(
        "UPDATE vehicle_reservations SET status='ACTIVE',released_at=NULL WHERE id=?",
      )
      .bind(moved)
      .run(),
  ).rejects.toThrow('HR_RESERVATION_CONFLICT');
});

it('requires repositioning and snapshots the per-vehicle turnaround', async () => {
  const fixture = await useFixture();
  await db
    .prepare('UPDATE vehicles SET turnaround_minutes=75 WHERE id=?')
    .bind(fixture.vehicleId)
    .run();
  const input = {
    ...(await quotedBooking()),
    ...fixture,
    repositionMinutes: null,
  };
  await expect(confirmBooking(db, input, operationKey())).rejects.toMatchObject(
    { code: 'REPOSITIONING_REQUIRED' },
  );
  const { id } = await confirmBooking(
    db,
    { ...input, repositionMinutes: 30 },
    operationKey(),
  );
  await db
    .prepare('UPDATE vehicles SET turnaround_minutes=0 WHERE id=?')
    .bind(fixture.vehicleId)
    .run();
  expect(
    await db
      .prepare(
        'SELECT occupied_end, turnaround_minutes, reposition_minutes FROM vehicle_reservations WHERE id=?',
      )
      .bind(id)
      .first(),
  ).toEqual({
    occupied_end: end + 105 * 60,
    turnaround_minutes: 75,
    reposition_minutes: 30,
  });
  await expect(
    rawBlock(fixture.vehicleId, returns, end + 106 * 60).run(),
  ).rejects.toThrow('HR_RESERVATION_CONFLICT');
});

it('rejects confirmations without an active owner or with excess passengers', async () => {
  const fixture = await useFixture();
  const ordinary = {
    ...(await quotedBooking()),
    ...fixture,
    repositionMinutes: 0,
  };
  await expect(
    confirmBooking(
      db,
      { ...ordinary, ownerId: 'test-unknown-owner' },
      operationKey(),
    ),
  ).rejects.toMatchObject({ code: 'INVALID_OWNER' });
  await expectUnconfirmed(ordinary.bookingId);
  const overCapacity = {
    ...(await quotedBooking({ passengers: 5 })),
    ...fixture,
    repositionMinutes: 0,
  };
  await expect(
    confirmBooking(db, overCapacity, operationKey()),
  ).rejects.toMatchObject({ code: 'CAPACITY_EXCEEDED' });
  await expectUnconfirmed(overCapacity.bookingId);
});

it('rejects unaccepted and stale quotations and preserves issued monetary history', async () => {
  const fixture = await useFixture();
  const input = {
    ...(await quotedBooking({ accepted: false })),
    ...fixture,
    repositionMinutes: 0,
  };
  await expect(confirmBooking(db, input, operationKey())).rejects.toMatchObject(
    { code: 'INVALID_QUOTATION' },
  );
  await expect(
    db
      .prepare('UPDATE quotations SET base_paise=0 WHERE id=?')
      .bind(input.quotationId)
      .run(),
  ).rejects.toThrow('HR_INVALID_QUOTATION');
  await acceptQuotation(db, input.quotationId, { kind: 'CUSTOMER' });
  const revision = await createQuotation(
    db,
    input.bookingId,
    2,
    now + 7200,
    quote,
  );
  expect(await getOfflineAdvanceStatus(db, input.bookingId)).toMatchObject({
    status: 'NOT_REQUESTED',
  });
  await expect(confirmBooking(db, input, operationKey())).rejects.toMatchObject(
    { code: 'INVALID_QUOTATION' },
  );
  await issueQuotation(db, revision);
  await acceptQuotation(db, revision, { kind: 'CUSTOMER' });
  await expect(
    confirmBooking(db, { ...input, quotationId: revision }, operationKey()),
  ).resolves.toMatchObject({ replayed: false });
});

it('rejects a previously accepted quotation once it expires', async () => {
  const fixture = await useFixture();
  const expiresAt = utcNow() + 4;
  const quoted = await quotedBooking({ expiresAt });
  const delay = Math.max(0, expiresAt * 1000 - Date.now() + 150);
  await new Promise((resolve) => setTimeout(resolve, delay));
  expect(await getOfflineAdvanceStatus(db, quoted.bookingId)).toMatchObject({
    status: 'NOT_REQUESTED',
  });
  await expect(
    confirmBooking(
      db,
      { ...quoted, ...fixture, repositionMinutes: 0 },
      operationKey(),
    ),
  ).rejects.toMatchObject({ code: 'EXPIRED_QUOTATION' });
  await expectUnconfirmed(quoted.bookingId);
}, 12_000);

describe.each([1, 2, 3])('D1 concurrent reservation round %i', () => {
  it('commits exactly one of four simultaneous overlapping confirmations', async () => {
    const fixture = await useFixture();
    const candidates = await Promise.all(
      Array.from({ length: 4 }, () => quotedBooking()),
    );
    const results = await Promise.allSettled(
      candidates.map((booking) =>
        confirmBooking(
          db,
          { ...booking, ...fixture, repositionMinutes: 0 },
          operationKey(),
        ),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    for (const [i, result] of results.entries()) {
      const candidate = candidates[i]!;
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({ code: 'RESERVATION_CONFLICT' });
        await expectUnconfirmed(candidate.bookingId);
      } else {
        expect(await count('vehicle_reservations', candidate.bookingId)).toBe(
          1,
        );
        expect(await count('booking_status_history', candidate.bookingId)).toBe(
          3,
        );
        expect(await count('notification_outbox', candidate.bookingId)).toBe(2);
        expect(
          await db
            .prepare('SELECT status FROM bookings WHERE id=?')
            .bind(candidate.bookingId)
            .first('status'),
        ).toBe('CONFIRMED');
      }
    }
  });
});

it('uses two D1 reads for an advisory availability check', async () => {
  const fixture = await useFixture();
  const statements: string[] = [];
  const observed = new Proxy(db, {
    get(target, property, receiver) {
      if (property !== 'prepare')
        return Reflect.get(target, property, receiver);
      return (query: string) => {
        statements.push(query);
        return target.prepare(query);
      };
    },
  });
  expect(
    await checkAvailability(observed, {
      ...fixture,
      start,
      serviceEnd: end,
      passengers: 4,
      repositionMinutes: 0,
    }),
  ).toEqual({ status: 'AVAILABLE_FOR_REQUEST', occupiedEnd: returns });
  expect(statements).toHaveLength(2);
  expect(statements[0]).toContain('left join "vehicles"');
  expect(statements[1]).toContain("= 'ACTIVE'");
});

it('protects a linked reservation from destructive SQLite replacement', async () => {
  const fixture = await useFixture();
  const quoted = await quotedBooking();
  const { id } = await confirmBooking(
    db,
    { ...fixture, ...quoted, repositionMinutes: 0 },
    operationKey(),
  );
  await expect(
    db
      .prepare(
        `
    INSERT OR REPLACE INTO vehicle_reservations (
      id, vehicle_id, category, occupied_start, service_end, occupied_end,
      reposition_minutes, turnaround_minutes, owner_id
    ) VALUES (?, ?, 'OWNER_BLOCK', ?, ?, ?, 0, 0, ?)`,
      )
      .bind(
        id,
        fixture.vehicleId,
        returns,
        returns + 1800,
        returns + 1800,
        ownerId,
      )
      .run(),
  ).rejects.toThrow('HR_INVALID_RESERVATION');
  expect(
    await db
      .prepare('SELECT id FROM vehicle_reservations WHERE booking_id = ?')
      .bind(quoted.bookingId)
      .first('id'),
  ).toBe(id);
});

it('rolls confirmation, history, outbox and idempotency back when a later D1 statement fails', async () => {
  const fixture = await useFixture();
  const booking = await quotedBooking();
  const reservation = db
    .prepare(
      `
    INSERT INTO vehicle_reservations (id,vehicle_id,booking_id,booking_version,quotation_id,category,
      occupied_start,service_end,occupied_end,reposition_minutes,turnaround_minutes,passengers,owner_id)
    VALUES ('test-rollback',?,?,?,?,'WEBSITE',?,?,?,0,60,4,?)`,
    )
    .bind(
      fixture.vehicleId,
      booking.bookingId,
      booking.expectedVersion,
      booking.quotationId,
      start,
      end,
      returns,
      ownerId,
    );
  await expect(
    db.batch([
      db
        .prepare(
          "INSERT INTO idempotency_keys (scope,key_hash,fingerprint,resource_id,expires_at) VALUES ('CONFIRMATION',?,?, 'test-rollback',?)",
        )
        .bind('a'.repeat(64), 'b'.repeat(64), now + 7200),
      reservation,
      db.prepare('UPDATE business_settings SET retention_days=-1 WHERE id=1'),
    ]),
  ).rejects.toThrow();
  await expectUnconfirmed(booking.bookingId);
  expect(
    await db
      .prepare(
        "SELECT count(*) AS n FROM idempotency_keys WHERE resource_id='test-rollback'",
      )
      .first('n'),
  ).toBe(0);
  await expect(
    confirmBooking(
      db,
      { ...booking, ...fixture, expectedVersion: 0, repositionMinutes: 0 },
      operationKey(),
    ),
  ).rejects.toMatchObject({ code: 'CONCURRENCY_CONFLICT' });
  await expectUnconfirmed(booking.bookingId);
});

it('rolls the reservation and booking back when the confirmation outbox cannot be inserted', async () => {
  const fixture = await useFixture();
  const booking = await quotedBooking();
  await db
    .prepare(
      "INSERT INTO notification_outbox (id,event_type,booking_id,dedupe_key) VALUES ('synthetic-outbox-conflict','BOOKING_CONFIRMED',?,?)",
    )
    .bind(booking.bookingId, 'BOOKING_CONFIRMED:' + booking.bookingId)
    .run();
  await expect(
    confirmBooking(
      db,
      { ...booking, ...fixture, repositionMinutes: 0 },
      operationKey(),
    ),
  ).rejects.toMatchObject({ code: 'CONSTRAINT_REJECTED' });
  expect(await count('vehicle_reservations', booking.bookingId)).toBe(0);
  expect(await count('booking_status_history', booking.bookingId)).toBe(2);
  expect(await count('notification_outbox', booking.bookingId)).toBe(2);
  expect(
    await db
      .prepare('SELECT status FROM bookings WHERE id=?')
      .bind(booking.bookingId)
      .first('status'),
  ).toBe('QUOTED');
});

it('replays simultaneous booking and confirmation requests and rejects changed or expired keys', async () => {
  const bookingKey = operationKey();
  const created = await Promise.all([
    createBooking(db, draft(), bookingKey, now),
    createBooking(db, draft(), bookingKey, now),
  ]);
  const [first, second] = created;
  expect(first.id).toBe(second.id);
  expect(created.filter((result) => !result.replayed)).toHaveLength(1);
  await expect(
    createBooking(db, draft(3), bookingKey, now),
  ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  await expect(
    createBooking(db, draft(), bookingKey, now + 86400),
  ).rejects.toMatchObject({ code: 'IDEMPOTENCY_EXPIRED' });

  const fixture = await useFixture();
  const booking = await quotedBooking();
  const key = operationKey();
  const input = { ...fixture, ...booking, repositionMinutes: 0 };
  const confirmations = await Promise.all([
    confirmBooking(db, input, key),
    confirmBooking(db, input, key),
  ]);
  expect(confirmations[0]!.id).toBe(confirmations[1]!.id);
  expect(confirmations.filter((result) => !result.replayed)).toHaveLength(1);
  expect(await count('vehicle_reservations', booking.bookingId)).toBe(1);
  await expect(
    confirmBooking(db, { ...input, repositionMinutes: 15 }, key),
  ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
});

it('releases cancelled occupancy, preserves completed turnaround and bounds terminal retention', async () => {
  const first = await useFixture();
  const cancelled = await quotedBooking();
  await confirmBooking(
    db,
    { ...first, ...cancelled, repositionMinutes: 0 },
    operationKey(),
  );
  await transitionBooking(
    db,
    {
      id: cancelled.bookingId,
      expectedVersion: 2,
      to: 'CANCELLED',
      actor: activeOwner,
    },
    now + 120,
  );
  expect(
    await db
      .prepare('SELECT status FROM vehicle_reservations WHERE booking_id=?')
      .bind(cancelled.bookingId)
      .first('status'),
  ).toBe('RELEASED');
  await expect(
    rawBlock(first.vehicleId, start, end).run(),
  ).resolves.toBeDefined();
  await expect(
    transitionBooking(
      db,
      {
        id: cancelled.bookingId,
        expectedVersion: 3,
        to: 'QUOTED',
        actor: activeOwner,
      },
      now + 121,
    ),
  ).rejects.toMatchObject({ code: 'INVALID_BOOKING_TRANSITION' });

  const second = await useFixture();
  const completed = await quotedBooking();
  await confirmBooking(
    db,
    { ...second, ...completed, repositionMinutes: 30 },
    operationKey(),
  );
  await transitionBooking(
    db,
    {
      id: completed.bookingId,
      expectedVersion: 2,
      to: 'IN_PROGRESS',
      actor: activeOwner,
    },
    start,
  );
  await transitionBooking(
    db,
    {
      id: completed.bookingId,
      expectedVersion: 3,
      to: 'COMPLETED',
      actor: activeOwner,
    },
    end,
  );
  expect(
    await db
      .prepare(
        'SELECT terminal_at,retention_eligible_at FROM bookings WHERE id=?',
      )
      .bind(completed.bookingId)
      .first(),
  ).toEqual({ terminal_at: end, retention_eligible_at: end + 365 * 86400 });
  await expect(
    rawBlock(second.vehicleId, returns, returns + 3599).run(),
  ).rejects.toThrow('HR_RESERVATION_CONFLICT');
  const activeFixture = await useFixture();
  const active = await quotedBooking();
  await confirmBooking(
    db,
    { ...activeFixture, ...active, repositionMinutes: 0 },
    operationKey(),
  );
  const eligible = await listRetentionCandidates(db, end + 365 * 86400, 100);
  expect(eligible).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: completed.bookingId }),
      expect.objectContaining({ id: cancelled.bookingId }),
    ]),
  );
  expect(eligible.some(({ id }) => id === active.bookingId)).toBe(false);
  await expect(listRetentionCandidates(db, end, 101)).rejects.toMatchObject({
    code: 'INVALID_INPUT',
  });
});

it('keeps owner-recorded payments independent of confirmation and prevents over-refunds', async () => {
  await useFixture();
  const booking = await quotedBooking();
  const receipt = {
    bookingId: booking.bookingId,
    ownerId,
    kind: 'RECEIPT',
    method: 'CASH',
  } as const;
  expect(await getOfflineAdvanceStatus(db, booking.bookingId)).toMatchObject({
    status: 'AWAITING_PAYMENT',
  });
  const id = await recordOfflinePayment(db, { ...receipt, amountPaise: 8_000 });
  expect(await getOfflineAdvanceStatus(db, booking.bookingId)).toMatchObject({
    status: 'PARTIALLY_RECORDED',
  });
  const laterReceipt = await recordOfflinePayment(db, {
    ...receipt,
    amountPaise: 12_000,
  });
  expect(await getOfflineAdvanceStatus(db, booking.bookingId)).toEqual({
    status: 'FULLY_RECORDED',
    recordedPaise: 20_000,
    reversedPaise: 0,
  });
  const refund = { ...receipt, kind: 'REFUND', originalReceiptId: id } as const;
  await expect(
    recordOfflinePayment(db, { ...refund, amountPaise: 8_001 }),
  ).rejects.toMatchObject({ code: 'INVALID_PAYMENT' });
  await recordOfflinePayment(db, { ...refund, amountPaise: 8_000 });
  expect(await getOfflineAdvanceStatus(db, booking.bookingId)).toEqual({
    status: 'PARTIALLY_RECORDED',
    recordedPaise: 12_000,
    reversedPaise: 8_000,
  });
  await recordOfflinePayment(db, {
    ...refund,
    originalReceiptId: laterReceipt,
    amountPaise: 12_000,
  });
  expect(await getOfflineAdvanceStatus(db, booking.bookingId)).toEqual({
    status: 'REFUNDED_OR_REVERSED',
    recordedPaise: 0,
    reversedPaise: 20_000,
  });
  await expectUnconfirmed(booking.bookingId);
});

it('redacts private data from domain results and never stores raw idempotency inputs', async () => {
  await useFixture();
  const key = operationKey();
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...messages) => logs.push(messages);
  try {
    const result = await createBooking(db, draft(), key, now);
    expect(Object.keys(result).sort()).toEqual(['id', 'replayed']);
    const row = await db
      .prepare(
        'SELECT key_hash,fingerprint FROM idempotency_keys WHERE resource_id=?',
      )
      .bind(result.id)
      .first();
    expect(JSON.stringify(row)).not.toContain(key);
    expect(JSON.stringify(row)).not.toContain('traveler@example.test');
    expect(row).toMatchObject({
      key_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    await expect(
      createBooking(
        db,
        { ...draft(), customerName: '\u0000' },
        operationKey(),
        now,
      ),
    ).rejects.toMatchObject({ message: 'The supplied details are invalid.' });
  } finally {
    console.error = original;
  }
  expect(logs).toEqual([]);
});

it('stores only digest-shaped session and tracking material and exposes neither through HTTP', async () => {
  await useFixture();
  const { id } = await createBooking(db, draft(), operationKey(), now);
  const sessionDigest = 'a'.repeat(64);
  const trackingDigest = 'f'.repeat(64);
  const session = db.prepare(
    'INSERT INTO admin_sessions (id,owner_id,token_hash,expires_at) VALUES (?,?,?,?)',
  );
  await expect(
    session
      .bind('test-invalid-session', ownerId, 'synthetic-plaintext', now + 3600)
      .run(),
  ).rejects.toThrow();
  await session
    .bind('test-digest-session', ownerId, sessionDigest, now + 3600)
    .run();
  const tracking = db.prepare(
    'UPDATE bookings SET tracking_token_hash=?,tracking_expires_at=?,version=version+1 WHERE id=?',
  );
  await expect(
    tracking.bind('synthetic-plaintext', now + 3600, id).run(),
  ).rejects.toThrow();
  await tracking.bind(trackingDigest, now + 3600, id).run();
  for (const [path, expected] of [
    ['/api/v1/bookings/track', 503],
    ['/api/v1/admin/sessions', 401],
  ] as const) {
    const result = await app.request(path, { method: 'POST' }, { DB: db });
    expect(result.status).toBe(expected);
    const body = await result.text();
    for (const secret of [
      trackingDigest,
      sessionDigest,
      'traveler@example.test',
      'Synthetic Traveler',
    ]) {
      expect(body).not.toContain(secret);
    }
  }
});

it('releases an early-completed five-day trip after its snapshotted buffer and preserves the original dates', async () => {
  const fixture = await useFixture();
  const second = await useFixture();
  const startAt = start;
  const scheduled = startAt + 5 * 86400;
  const actual = startAt + 3 * 86400 + 5 * 3600;
  const booking = await createBooking(
    db,
    { ...draft(), requestedStart: startAt, requestedEnd: scheduled },
    operationKey(),
    now,
  );
  const q = await createQuotation(db, booking.id, 1, now + 7200, quote);
  await issueQuotation(db, q);
  await transitionBooking(db, {
    id: booking.id,
    expectedVersion: 0,
    to: 'QUOTED',
    actor: activeOwner,
  });
  await acceptQuotation(db, q, {
    kind: 'OWNER',
    ownerId,
    reason: 'Synthetic agreement',
  });
  const { id: rid } = await confirmBooking(
    db,
    {
      ...fixture,
      bookingId: booking.id,
      quotationId: q,
      expectedVersion: 1,
      repositionMinutes: 0,
    },
    operationKey(),
  );
  const overlap = {
    vehicleId: fixture.vehicleId,
    start: startAt,
    serviceEnd: scheduled,
    passengers: 4,
    repositionMinutes: 0,
  };
  expect(await checkAvailability(db, overlap)).toMatchObject({
    status: 'UNAVAILABLE',
  });
  expect(
    await checkAvailability(db, { ...overlap, vehicleId: second.vehicleId }),
  ).toMatchObject({ status: 'AVAILABLE_FOR_REQUEST' });
  await expect(
    transitionBooking(
      db,
      {
        id: booking.id,
        expectedVersion: 2,
        to: 'IN_PROGRESS',
        actor: activeOwner,
      },
      startAt - 1,
    ),
  ).rejects.toMatchObject({ code: 'INVALID_TIME_RANGE' });
  await transitionBooking(
    db,
    {
      id: booking.id,
      expectedVersion: 2,
      to: 'IN_PROGRESS',
      actor: activeOwner,
    },
    startAt,
  );
  await transitionBooking(
    db,
    { id: booking.id, expectedVersion: 3, to: 'COMPLETED', actor: activeOwner },
    actual,
  );
  expect(
    await db
      .prepare(
        'SELECT requested_start,requested_end,terminal_at FROM bookings WHERE id=?',
      )
      .bind(booking.id)
      .first(),
  ).toEqual({
    requested_start: startAt,
    requested_end: scheduled,
    terminal_at: actual,
  });
  expect(
    await db
      .prepare(
        'SELECT scheduled_end,actual_completion,occupied_end FROM vehicle_schedule WHERE id=?',
      )
      .bind(rid)
      .first(),
  ).toEqual({
    scheduled_end: scheduled,
    actual_completion: actual,
    occupied_end: actual + 3600,
  });
  const newTrip = {
    ...overlap,
    start: actual + 3600,
    serviceEnd: actual + 7200,
  };
  expect(
    await checkAvailability(db, { ...newTrip, start: actual + 3599 }),
  ).toMatchObject({ status: 'UNAVAILABLE' });
  expect(await checkAvailability(db, newTrip)).toMatchObject({
    status: 'AVAILABLE_FOR_REQUEST',
  });
  await block(fixture.vehicleId, actual + 3600, actual + 7200);
  const fleet = await getFleetCalendar(db, actual + 1800);
  const car = fleet.vehicles.find((v) => v.id === fixture.vehicleId)!;
  expect(car).toMatchObject({
    currentStatus: 'TURNAROUND',
    nextAvailable: actual + 7200,
    last_scheduled_end: scheduled,
    last_actual_completion: actual,
  });
  expect(car.upcoming).toHaveLength(1);
  expect(fleet.vehicles.find((v) => v.id === second.vehicleId)).toMatchObject({
    currentStatus: 'AVAILABLE',
    nextAvailable: actual + 1800,
  });
  expect(
    await db
      .prepare(
        'SELECT kind,previous_end,new_end FROM vehicle_reservation_end_history WHERE reservation_id=?',
      )
      .bind(rid)
      .first(),
  ).toEqual({ kind: 'COMPLETION', previous_end: scheduled, new_end: actual });
});

it('extends atomically, rejects conflict or stale return, and preserves planned history on completion', async () => {
  const fixture = await useFixture();
  const booking = await quotedBooking();
  const { id: rid } = await confirmBooking(
    db,
    { ...fixture, ...booking, repositionMinutes: 0 },
    operationKey(),
  );
  await block(fixture.vehicleId, end + 7200, end + 10800, 'MAINTENANCE');
  const args = { bookingId: booking.bookingId, ownerId, expectedEnd: end };
  // Same vehicle: extension plus turnaround overlaps maintenance.
  await expect(
    extendBooking(db, { ...args, newEnd: end + 3601 }),
  ).rejects.toMatchObject({ code: 'RESERVATION_CONFLICT' });
  await expect(
    extendBooking(db, { ...args, newEnd: end - 1 }),
  ).rejects.toMatchObject({ code: 'INVALID_TIME_RANGE' });
  await extendBooking(db, { ...args, newEnd: end + 3600 });
  await expect(
    extendBooking(db, { ...args, newEnd: end + 1800 }),
  ).rejects.toMatchObject({ code: 'CONCURRENCY_CONFLICT' });
  await transitionBooking(
    db,
    {
      id: booking.bookingId,
      expectedVersion: 2,
      to: 'IN_PROGRESS',
      actor: activeOwner,
    },
    start,
  );
  // Late completion would overlap maintenance. Booking must remain in progress.
  await expect(
    transitionBooking(
      db,
      {
        id: booking.bookingId,
        expectedVersion: 3,
        to: 'COMPLETED',
        actor: activeOwner,
      },
      end + 3601,
    ),
  ).rejects.toMatchObject({ code: 'RESERVATION_CONFLICT' });
  expect(
    await db
      .prepare('SELECT status FROM bookings WHERE id=?')
      .bind(booking.bookingId)
      .first('status'),
  ).toBe('IN_PROGRESS');
  await transitionBooking(
    db,
    {
      id: booking.bookingId,
      expectedVersion: 3,
      to: 'COMPLETED',
      actor: activeOwner,
    },
    end + 1800,
  );
  expect(
    await db
      .prepare(
        'SELECT original_end,scheduled_end,actual_completion,occupied_end FROM vehicle_schedule WHERE id=?',
      )
      .bind(rid)
      .first(),
  ).toEqual({
    original_end: end,
    scheduled_end: end + 3600,
    actual_completion: end + 1800,
    occupied_end: end + 5400,
  });
  expect(
    (
      await db
        .prepare(
          'SELECT kind FROM vehicle_reservation_end_history WHERE reservation_id=? ORDER BY id',
        )
        .bind(rid)
        .all()
    ).results,
  ).toEqual([{ kind: 'EXTENSION' }, { kind: 'COMPLETION' }]);
  await expect(
    extendBooking(db, {
      bookingId: booking.bookingId,
      ownerId,
      expectedEnd: end + 1800,
      newEnd: end + 2700,
    }),
  ).rejects.toMatchObject({ code: 'CONCURRENCY_CONFLICT' });
});

it('serializes concurrent extensions and reservations at the database boundary', async () => {
  const fixture = await useFixture();
  const booking = await quotedBooking();
  const { id: rid } = await confirmBooking(
    db,
    { ...fixture, ...booking, repositionMinutes: 0 },
    operationKey(),
  );
  const results = await Promise.allSettled([
    extendBooking(db, {
      bookingId: booking.bookingId,
      ownerId,
      expectedEnd: end,
      newEnd: end + 3600,
    }),
    block(fixture.vehicleId, returns, returns + 1800),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(
    results
      .filter((r) => r.status === 'rejected')
      .map((r) => (r as PromiseRejectedResult).reason.code),
  ).toEqual(['RESERVATION_CONFLICT']);
  const result = await db
    .prepare('SELECT service_end FROM vehicle_reservations WHERE id=?')
    .bind(rid)
    .first<number>('service_end');
  expect([end, end + 3600]).toContain(result);
});

it('keeps an overdue trip unavailable after planned occupancy ends, without blocking another vehicle', async () => {
  const fixture = await useFixture();
  const second = await useFixture();
  const oldNow = utcNow() - 3 * 3600;
  const oldStart = oldNow + 60,
    oldEnd = oldStart + 3600;
  const booking = await createBooking(
    db,
    {
      ...draft(),
      requestedStart: oldStart,
      requestedEnd: oldEnd,
      privacyAcknowledgedAt: oldNow,
    },
    operationKey(),
    oldNow,
  );
  const q = await createQuotation(
    db,
    booking.id,
    1,
    utcNow() + 7200,
    quote,
    oldNow,
  );
  await issueQuotation(db, q);
  await transitionBooking(
    db,
    { id: booking.id, expectedVersion: 0, to: 'QUOTED', actor: activeOwner },
    oldNow,
  );
  await acceptQuotation(
    db,
    q,
    { kind: 'OWNER', ownerId, reason: 'Synthetic agreement' },
    oldNow,
  );
  await confirmBooking(
    db,
    {
      ...fixture,
      bookingId: booking.id,
      quotationId: q,
      expectedVersion: 1,
      repositionMinutes: 0,
    },
    operationKey(),
    oldNow,
  );
  await transitionBooking(
    db,
    {
      id: booking.id,
      expectedVersion: 2,
      to: 'IN_PROGRESS',
      actor: activeOwner,
    },
    oldStart,
  );
  const later = {
    vehicleId: fixture.vehicleId,
    start,
    serviceEnd: end,
    passengers: 4,
    repositionMinutes: 0,
  };
  expect(await checkAvailability(db, later)).toMatchObject({
    status: 'UNAVAILABLE',
  });
  expect(
    await checkAvailability(db, { ...later, vehicleId: second.vehicleId }),
  ).toMatchObject({ status: 'AVAILABLE_FOR_REQUEST' });
  await expect(block(fixture.vehicleId, start, end)).rejects.toMatchObject({
    code: 'RESERVATION_CONFLICT',
  });
  expect(
    (await getFleetCalendar(db)).vehicles.find(
      (v) => v.id === fixture.vehicleId,
    ),
  ).toMatchObject({ currentStatus: 'OVERDUE', nextAvailable: null });
  expect(await checkFleetAvailability(db, { ...later })).toMatchObject({
    status: 'AVAILABLE_FOR_REQUEST',
  });
  await extendBooking(db, {
    bookingId: booking.id,
    ownerId,
    expectedEnd: oldEnd,
    newEnd: utcNow() + 3600,
  });
  expect(await checkAvailability(db, later)).toMatchObject({
    status: 'AVAILABLE_FOR_REQUEST',
  });
  await transitionBooking(db, {
    id: booking.id,
    expectedVersion: 3,
    to: 'COMPLETED',
    actor: activeOwner,
  });
  expect(
    (await getFleetCalendar(db)).vehicles.find(
      (v) => v.id === fixture.vehicleId,
    ),
  ).toMatchObject({ currentStatus: 'TURNAROUND' });
});

it('late completion extends vehicle occupancy when no subsequent booking conflicts', async () => {
  const fixture = await useFixture();
  const booking = await quotedBooking();
  const { id } = await confirmBooking(
    db,
    { ...fixture, ...booking, repositionMinutes: 15 },
    operationKey(),
  );
  await transitionBooking(
    db,
    {
      id: booking.bookingId,
      expectedVersion: 2,
      to: 'IN_PROGRESS',
      actor: activeOwner,
    },
    start,
  );
  await transitionBooking(
    db,
    {
      id: booking.bookingId,
      expectedVersion: 3,
      to: 'COMPLETED',
      actor: activeOwner,
    },
    end + 1200,
  );
  expect(
    await db
      .prepare(
        'SELECT scheduled_end,actual_completion,occupied_end FROM vehicle_schedule WHERE id=?',
      )
      .bind(id)
      .first(),
  ).toEqual({
    scheduled_end: end,
    actual_completion: end + 1200,
    occupied_end: end + 1200 + 4500,
  });
});

it('does not disclose the fleet calendar to anonymous callers', async () => {
  const result = await app.request('/api/v1/admin/fleet', undefined, {
    DB: db,
  });
  expect(result.status).toBe(401);
  expect(await result.text()).not.toContain('Fixture vehicle');
});

it('locks conflicting admin assignment options independently and recalculates repositioning', async () => {
  const occupied = await useFixture();
  const free = await useFixture();
  const repositionConflict = await useFixture();
  const tooSmall = await useFixture();
  const maintenance = await useFixture();
  const booking = await quotedBooking();
  await block(occupied.vehicleId, start, end, 'MAINTENANCE');
  const policy = await getPolicy(db);
  const near = end + 60 * policy.defaultTurnaroundMinutes + 120;
  await block(repositionConflict.vehicleId, near, near + 3600);
  await db
    .prepare(
      'UPDATE vehicles SET registered_seats=3,passenger_capacity=2 WHERE id=?',
    )
    .bind(tooSmall.vehicleId)
    .run();
  await db
    .prepare("UPDATE vehicles SET status='MAINTENANCE' WHERE id=?")
    .bind(maintenance.vehicleId)
    .run();
  const first = await getAssignmentAvailability(db, booking.bookingId, 0);
  const statuses = Object.fromEntries(
    first.vehicles.map((v) => [v.id, v.status]),
  );
  expect(statuses[occupied.vehicleId]).toBe('UNAVAILABLE');
  expect(statuses[free.vehicleId]).toBe('AVAILABLE_FOR_REQUEST');
  expect(statuses[repositionConflict.vehicleId]).toBe('AVAILABLE_FOR_REQUEST');
  expect(statuses[tooSmall.vehicleId]).toBe('CAPACITY_EXCEEDED');
  expect(statuses[maintenance.vehicleId]).toBe('MAINTENANCE');
  const later = await getAssignmentAvailability(db, booking.bookingId, 5);
  expect(
    later.vehicles.find((v) => v.id === repositionConflict.vehicleId)?.status,
  ).toBe('UNAVAILABLE');
  await expect(
    getAssignmentAvailability(db, booking.bookingId, -1),
  ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const path =
    '/api/v1/admin/assignment-availability?bookingId=' +
    encodeURIComponent(booking.bookingId) +
    '&repositionMinutes=0';
  expect((await app.request(path, {}, { DB: db })).status).toBe(401);
  // A current, authenticated owner may call the read-only endpoint.
  await db
    .prepare(
      "INSERT INTO owner_accounts(id,login_identifier,status,external_identity) VALUES ('himalayan-owner','assignment-owner','ACTIVE','test:assignment-owner') ON CONFLICT(id) DO UPDATE SET status='ACTIVE'",
    )
    .run();
  const token = 'b'.repeat(64);
  const digest = Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
  ).toString('hex');
  await db
    .prepare(
      'INSERT INTO admin_sessions (id, owner_id, token_hash, expires_at) VALUES (?,?,?,?)',
    )
    .bind('assignment-session', 'himalayan-owner', digest, now + 3600)
    .run();
  const result = await app.request(
    path,
    { headers: { Cookie: 'hr_session=' + token } },
    { DB: db },
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    vehicles: expect.arrayContaining([
      expect.objectContaining({
        id: occupied.vehicleId,
        name: 'Fixture vehicle',
        status: 'UNAVAILABLE',
      }),
      expect.objectContaining({
        id: free.vehicleId,
        name: 'Fixture vehicle',
        status: 'AVAILABLE_FOR_REQUEST',
      }),
    ]),
  });
  // A vehicle is not reserved merely by previewing it.
  expect(await count('vehicle_reservations', booking.bookingId)).toBe(0);
});

it('prevents independent driver double-booking across vehicles, blocks and extensions; releases after completion/cancellation', async () => {
  const car1 = await useFixture(),
    car2 = await useFixture();
  const d1 = 'driver-' + crypto.randomUUID(),
    d2 = 'driver-' + crypto.randomUUID();
  await db.batch([
    db
      .prepare('INSERT INTO drivers(id,name,phone) VALUES(?,?,?)')
      .bind(d1, 'Fixture Driver One', '+12025550171'),
    db
      .prepare('INSERT INTO drivers(id,name,phone) VALUES(?,?,?)')
      .bind(d2, 'Fixture Driver Two', '+12025550172'),
  ]);
  const booking1 = await quotedBooking(),
    booking2 = await quotedBooking();
  const driver1 = await driverAssignment(db, d1, car1.vehicleId);
  await confirmBooking(
    db,
    { ...car1, ...booking1, repositionMinutes: 0, driver: driver1 },
    operationKey(),
  );
  await expect(
    confirmBooking(
      db,
      {
        ...car2,
        ...booking2,
        repositionMinutes: 0,
        driver: await driverAssignment(db, d1, car2.vehicleId),
      },
      operationKey(),
    ),
  ).rejects.toMatchObject({ code: 'DRIVER_CONFLICT' });
  await expectUnconfirmed(booking2.bookingId);
  expect(
    await driverAvailability(db, start, returns, booking2.bookingId),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: d1, status: 'UNAVAILABLE' }),
      expect.objectContaining({ id: d2, status: 'AVAILABLE' }),
    ]),
  );
  await expect(
    blockDriver(db, { driverId: d1, start, end }),
  ).rejects.toMatchObject({ code: 'DRIVER_CONFLICT' });
  await blockDriver(db, {
    driverId: d2,
    start: returns + 60,
    end: returns + 3600,
  });
  await confirmBooking(
    db,
    {
      ...car2,
      ...booking2,
      repositionMinutes: 0,
      driver: await driverAssignment(db, d2, car2.vehicleId),
    },
    operationKey(),
  );
  await expect(
    extendBooking(db, {
      bookingId: booking2.bookingId,
      ownerId,
      expectedEnd: end,
      newEnd: end + 120,
    }),
  ).rejects.toMatchObject({ code: 'DRIVER_CONFLICT' });
  await transitionBooking(
    db,
    {
      id: booking1.bookingId,
      expectedVersion: 2,
      to: 'IN_PROGRESS',
      actor: activeOwner,
    },
    start,
  );
  await transitionBooking(
    db,
    {
      id: booking1.bookingId,
      expectedVersion: 3,
      to: 'COMPLETED',
      actor: activeOwner,
    },
    start + 600,
  );
  expect(
    await driverAvailability(db, start + 4200, returns, booking2.bookingId),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: d1, status: 'AVAILABLE' }),
    ]),
  );
  await transitionBooking(db, {
    id: booking2.bookingId,
    expectedVersion: 2,
    to: 'CANCELLED',
    actor: activeOwner,
    reason: 'Fixture cancellation',
  });
  expect(await driverAvailability(db, start, end, 'other')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: d2, status: 'AVAILABLE' }),
    ]),
  );
});
