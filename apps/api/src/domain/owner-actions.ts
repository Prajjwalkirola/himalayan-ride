import { recordOfflinePayment } from './offline-payments';
import { transitionBooking } from './bookings';
import { createQuotation, issueQuotation, acceptQuotation } from './quotations';
import {
  confirmBooking,
  reserveStandalone,
  extendBooking,
} from './reservations';
import { DomainError } from './errors';
import { driverAssignment, updateDriverDetails } from './driver-details';
export const ownerId = 'himalayan-owner';
export const vehicleId = 'himalayan-innova';
export async function ownerAction(
  db: D1Database,
  input: Record<string, unknown>,
) {
  const action = input.action;
  const selectedVehicle =
    typeof input.vehicleId === 'string' ? input.vehicleId : null;
  if ((action === 'confirm' || action === 'block') && !selectedVehicle)
    throw new DomainError('INVALID_INPUT');
  if (action === 'block') {
    if (!['MAINTENANCE', 'OWNER_BLOCK'].includes(String(input.category)))
      throw new DomainError('INVALID_INPUT');
    return reserveStandalone(db, {
      ownerId,
      vehicleId: selectedVehicle!,
      category: input.category as 'MAINTENANCE' | 'OWNER_BLOCK',
      start: Number(input.start),
      serviceEnd: Number(input.end),
    });
  }
  const id = String(input.id ?? '');
  const row = await db
    .prepare('SELECT id,status,version FROM bookings WHERE id=?')
    .bind(id)
    .first<{ id: string; status: string; version: number }>();
  if (!row) throw new DomainError('MISSING_RECORD');
  const actor = { category: 'OWNER' as const, id: ownerId };
  if (action === 'assign-driver') {
    if (!['CONFIRMED', 'IN_PROGRESS'].includes(row.status))
      throw new DomainError('INVALID_BOOKING_TRANSITION');
    return updateDriverDetails(db, id, input.driverId);
  }
  if (action === 'extend') {
    if (
      !['CONFIRMED', 'IN_PROGRESS'].includes(row.status) ||
      typeof input.expectedEnd !== 'number' ||
      typeof input.newEnd !== 'number'
    )
      throw new DomainError('INVALID_INPUT');
    return extendBooking(db, {
      bookingId: id,
      ownerId,
      expectedEnd: input.expectedEnd,
      newEnd: input.newEnd,
    });
  }
  if (action === 'payment') {
    if (
      !['QUOTED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(row.status)
    )
      throw new DomainError('INVALID_PAYMENT');
    if (
      !['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'].includes(
        String(input.method),
      ) ||
      typeof input.amountPaise !== 'number'
    )
      throw new DomainError('INVALID_PAYMENT');
    return recordOfflinePayment(db, {
      bookingId: id,
      ownerId,
      kind: 'RECEIPT',
      amountPaise: input.amountPaise,
      method: input.method as 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'OTHER',
    });
  }
  if (action === 'quote') {
    if (!['PENDING', 'QUOTED'].includes(row.status))
      throw new DomainError('INVALID_BOOKING_TRANSITION');
    const total = Number(input.totalPaise);
    const advance = Number(input.advancePaise);
    const revision = await db
      .prepare(
        'SELECT coalesce(max(revision),0)+1 AS revision FROM quotations WHERE booking_id=?',
      )
      .bind(id)
      .first<number>('revision');
    const quote = await createQuotation(
      db,
      id,
      revision ?? 1,
      Math.floor(Date.now() / 1000) + 86400,
      {
        basePaise: total,
        chargesPaise: 0,
        discountPaise: 0,
        totalPaise: total,
        advancePaise: advance,
      },
    );
    await issueQuotation(db, quote);
    if (row.status === 'PENDING')
      await transitionBooking(db, {
        id,
        expectedVersion: row.version,
        to: 'QUOTED',
        actor,
      });
    return quote;
  }
  if (action === 'confirm') {
    const driver = await driverAssignment(db, input.driverId, selectedVehicle!);
    const q = await db
      .prepare(
        'SELECT id,status,expires_at FROM quotations WHERE booking_id=? ORDER BY revision DESC LIMIT 1',
      )
      .bind(id)
      .first<{ id: string; status: string; expires_at: number }>();
    if (
      !q ||
      row.status !== 'QUOTED' ||
      q.expires_at <= Math.floor(Date.now() / 1000) ||
      (input.quoteId !== undefined && input.quoteId !== q.id) ||
      !['ISSUED', 'ACCEPTED'].includes(q.status)
    )
      throw new DomainError('INVALID_QUOTATION');
    if (q.status === 'ISSUED') {
      if (input.accepted !== true) throw new DomainError('INVALID_QUOTATION');
      await acceptQuotation(db, q.id, {
        kind: 'OWNER',
        ownerId,
        reason: 'Customer accepted offline; owner recorded acceptance.',
      });
    }
    return confirmBooking(
      db,
      {
        bookingId: id,
        expectedVersion: row.version,
        quotationId: q.id,
        vehicleId: selectedVehicle!,
        ownerId,
        repositionMinutes: Number(input.repositionMinutes),
        driver,
      },
      crypto.randomUUID(),
    );
  }
  if (
    action === 'transition' &&
    ['REJECTED', 'CANCELLED', 'IN_PROGRESS', 'COMPLETED'].includes(
      String(input.to),
    )
  ) {
    try {
      return await transitionBooking(db, {
        id,
        expectedVersion: row.version,
        to: input.to as 'REJECTED' | 'CANCELLED' | 'IN_PROGRESS' | 'COMPLETED',
        actor,
        reason: String(input.reason || 'Owner update'),
      });
    } catch (error) {
      if (
        input.to === 'COMPLETED' &&
        error instanceof DomainError &&
        error.code === 'RESERVATION_CONFLICT'
      )
        throw new DomainError('COMPLETION_CONFLICT');
      throw error;
    }
  }
  throw new DomainError('INVALID_INPUT');
}
