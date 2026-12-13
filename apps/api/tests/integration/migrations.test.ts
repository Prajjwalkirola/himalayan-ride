import { expect, it } from 'vitest';
import app from '../../src/index';
import { migrate, newLocalDatabase } from './local-d1';

it('preserves Phase 1 data and verification uncertainty while upgrading real D1', async () => {
  const platform = await newLocalDatabase();
  try {
    const db = platform.env.DB;
    await migrate(db, 'baseline');
    const oldHealth = await app.request('/api/v1/health', undefined, {
      DB: db,
    });
    expect(oldHealth.status).toBe(503);
    expect(oldHealth.headers.get('Cache-Control')).toBe('no-store');
    await db.batch([
      db.prepare(
        "INSERT INTO business_settings (id,timezone,updated_at) VALUES (1,'Asia/Kolkata',100)",
      ),
      db.prepare(
        "INSERT INTO vehicles (id,model,registered_seats,passenger_capacity,active,created_at) VALUES ('test-legacy','Legacy fixture',8,6,1,120)",
      ),
      db.prepare(
        "INSERT INTO vehicles (id,model,registered_seats,passenger_capacity,active,created_at) VALUES ('test-inactive','Inactive fixture',5,4,0,130)",
      ),
    ]);
    await migrate(db, 'upgrade');
    const newHealth = await app.request('/api/v1/health', undefined, {
      DB: db,
    });
    expect(newHealth.status).toBe(200);
    expect(
      await db.prepare('SELECT * FROM business_settings WHERE id = 1').first(),
    ).toMatchObject({
      id: 1,
      business_name: 'Himalayan Ride',
      timezone: 'Asia/Kolkata',
      updated_at: 100,
      created_at: 100,
      default_turnaround_minutes: 60,
      retention_days: 365,
      public_booking_enabled: 0,
      configuration_ready: 0,
    });
    expect(
      await db.prepare("SELECT * FROM vehicles WHERE id='test-legacy'").first(),
    ).toMatchObject({
      model: 'Legacy fixture',
      display_name: 'Legacy fixture',
      registered_seats: 8,
      passenger_capacity: 6,
      manufacturer: null,
      status: 'ACTIVE',
      capacity_status: 'UNVERIFIED',
      created_at: 120,
      updated_at: 120,
    });
    expect(
      await db
        .prepare("SELECT status FROM vehicles WHERE id='test-inactive'")
        .first('status'),
    ).toBe('INACTIVE');
    expect(
      (await db.prepare('PRAGMA foreign_key_check').all()).results,
    ).toEqual([]);
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'reservation_%'",
        )
        .first('n'),
    ).toBeGreaterThanOrEqual(5);
  } finally {
    await platform.dispose();
  }
});
