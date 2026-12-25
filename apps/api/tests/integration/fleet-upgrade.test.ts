import { readdir, readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createBooking, transitionBooking } from '../../src/domain/bookings';
import {
  createQuotation,
  issueQuotation,
  acceptQuotation,
} from '../../src/domain/quotations';
import {
  confirmBooking,
  reserveStandalone,
} from '../../src/domain/reservations';
import { checkFleetAvailability } from '../../src/domain/availability';
import { utcNow } from '../../src/domain/errors';
import { newLocalDatabase } from './local-d1';

it('upgrades an existing 0012 database and frees old early completions without rewriting customer records', async () => {
  const platform = await newLocalDatabase();
  const db = platform.env.DB;
  try {
    const directory = new URL('../../migrations/', import.meta.url);
    const files = (await readdir(directory))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    async function apply(file: string) {
      const sql = await readFile(new URL(file, directory), 'utf8');
      await db.batch(
        sql
          .split('--> statement-breakpoint')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => db.prepare(s)),
      );
    }
    for (const f of files.filter(
      (f) => f < '0013_dynamic_vehicle_availability.sql',
    ))
      await apply(f);
    await db.batch([
      db.prepare(
        'UPDATE business_settings SET configuration_ready=1 WHERE id=1',
      ),
      db.prepare(
        "INSERT INTO owner_accounts(id,login_identifier,status,external_identity) VALUES('fixture-owner','fixture-owner','ACTIVE','fixture:owner')",
      ),
      db.prepare(
        "INSERT INTO vehicles(id,display_name,model,manufacturer,registered_seats,passenger_capacity,capacity_status,status) VALUES('fixture-a','Innova Crysta','Innova Crysta','Toyota',7,6,'VERIFIED','ACTIVE'),('fixture-b','Innova Crysta','Innova Crysta','Toyota',7,6,'VERIFIED','ACTIVE')",
      ),
    ]);
    const now = utcNow(),
      start = now + 86400,
      end = start + 5 * 86400,
      actual = start + 3 * 86400;
    const ownerId = 'fixture-owner',
      actor = { category: 'OWNER', id: ownerId } as const;
    const booking = await createBooking(
      db,
      {
        customerName: 'Synthetic traveler',
        customerPhone: '+12025550123',
        pickup: 'Synthetic pickup',
        destination: 'Synthetic destination',
        tripType: 'ROUND_TRIP',
        requestedStart: start,
        requestedEnd: end,
        passengers: 4,
        privacyAcknowledgedAt: now,
        privacyPolicyVersion: 'fixture',
      },
      crypto.randomUUID(),
      now,
    );
    const quote = await createQuotation(db, booking.id, 1, now + 3600, {
      basePaise: 10000,
      chargesPaise: 0,
      discountPaise: 0,
      totalPaise: 10000,
      advancePaise: 0,
    });
    await issueQuotation(db, quote);
    await transitionBooking(db, {
      id: booking.id,
      expectedVersion: 0,
      to: 'QUOTED',
      actor,
    });
    await acceptQuotation(db, quote, {
      kind: 'OWNER',
      ownerId,
      reason: 'Synthetic agreement',
    });
    const { id } = await confirmBooking(
      db,
      {
        bookingId: booking.id,
        expectedVersion: 1,
        quotationId: quote,
        vehicleId: 'fixture-a',
        ownerId,
        repositionMinutes: 0,
      },
      crypto.randomUUID(),
    );
    await transitionBooking(
      db,
      { id: booking.id, expectedVersion: 2, to: 'IN_PROGRESS', actor },
      start,
    );
    await transitionBooking(
      db,
      { id: booking.id, expectedVersion: 3, to: 'COMPLETED', actor },
      actual,
    );
    expect(
      await db
        .prepare('SELECT occupied_end FROM vehicle_reservations WHERE id=?')
        .bind(id)
        .first('occupied_end'),
    ).toBe(end + 3600);
    await apply('0013_dynamic_vehicle_availability.sql');
    expect(
      await db
        .prepare('SELECT requested_end,terminal_at FROM bookings WHERE id=?')
        .bind(booking.id)
        .first(),
    ).toEqual({ requested_end: end, terminal_at: actual });
    expect(
      await db
        .prepare(
          'SELECT scheduled_end,actual_completion,occupied_end FROM vehicle_schedule WHERE id=?',
        )
        .bind(id)
        .first(),
    ).toEqual({
      scheduled_end: end,
      actual_completion: actual,
      occupied_end: actual + 3600,
    });
    const trip = {
      start: actual + 3600,
      serviceEnd: actual + 7200,
      passengers: 4,
      repositionMinutes: 0,
    };
    await reserveStandalone(
      db,
      {
        vehicleId: 'fixture-a',
        ownerId,
        start: trip.start,
        serviceEnd: trip.serviceEnd,
        category: 'MAINTENANCE',
      },
      now,
    );
    expect(await checkFleetAvailability(db, trip)).toMatchObject({
      status: 'AVAILABLE_FOR_REQUEST',
    });
    await reserveStandalone(
      db,
      {
        vehicleId: 'fixture-b',
        ownerId,
        start: trip.start,
        serviceEnd: trip.serviceEnd,
        category: 'OWNER_BLOCK',
      },
      now,
    );
    expect(await checkFleetAvailability(db, trip)).toMatchObject({
      status: 'UNAVAILABLE',
    });
    expect(
      (await db.prepare('PRAGMA foreign_key_check').all()).results,
    ).toEqual([]);
  } finally {
    await platform.dispose();
  }
}, 30000);
