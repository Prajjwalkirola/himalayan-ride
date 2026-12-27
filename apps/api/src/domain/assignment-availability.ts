import { durationSchema, idSchema } from '@himalayan/validation/reservation';
import { driverAvailability } from './driver-details';
import { checkAvailability } from './availability';
import { DomainError, readOrWrite } from './errors';

// The booking's stored interval and passenger count, not browser-supplied dates,
// determine which vehicles are assignable. This is advisory, not a reservation.
export async function getAssignmentAvailability(
  db: D1Database,
  bookingId: unknown,
  repositionMinutes: unknown,
  selectedVehicle?: string,
) {
  const id = idSchema.safeParse(bookingId);
  const minutes = durationSchema.safeParse(repositionMinutes);
  if (!id.success || !minutes.success) throw new DomainError('INVALID_INPUT');
  return readOrWrite(async () => {
    const booking = await db
      .prepare(
        'SELECT status, requested_start, requested_end, passengers FROM bookings WHERE id=?',
      )
      .bind(id.data)
      .first<{
        status: string;
        requested_start: number;
        requested_end: number;
        passengers: number;
      }>();
    if (!booking) throw new DomainError('MISSING_RECORD');
    if (['CONFIRMED', 'IN_PROGRESS'].includes(booking.status)) {
      const interval = await db
        .prepare(
          "SELECT occupied_start,occupied_end FROM vehicle_reservations WHERE booking_id=? AND status='ACTIVE'",
        )
        .bind(id.data)
        .first<{ occupied_start: number; occupied_end: number }>();
      if (!interval) throw new DomainError('INVALID_BOOKING_TRANSITION');
      return {
        vehicles: [],
        drivers: await driverAvailability(
          db,
          interval.occupied_start,
          interval.occupied_end,
          id.data,
        ),
      };
    }
    if (booking.status !== 'QUOTED')
      throw new DomainError('INVALID_BOOKING_TRANSITION');
    const fleet = await db
      .prepare(
        "SELECT id, display_name, status,registration_number,preferred_driver_id FROM vehicles WHERE status<>'RETIRED' ORDER BY display_name,id",
      )
      .all<{
        id: string;
        display_name: string;
        status: string;
        registration_number: string | null;
        preferred_driver_id: string | null;
      }>();
    const vehicles = await Promise.all(
      fleet.results.map(async (v) => {
        if (v.status !== 'ACTIVE')
          return {
            id: v.id,
            name: v.display_name,
            registrationNumber: v.registration_number,
            preferredDriverId: v.preferred_driver_id,
            status: v.status === 'MAINTENANCE' ? 'MAINTENANCE' : 'INACTIVE',
          };
        const result = await checkAvailability(db, {
          vehicleId: v.id,
          start: booking.requested_start,
          serviceEnd: booking.requested_end,
          passengers: booking.passengers,
          repositionMinutes: minutes.data,
        });
        return {
          id: v.id,
          name: v.display_name,
          registrationNumber: v.registration_number,
          preferredDriverId: v.preferred_driver_id,
          status:
            result.status === 'AVAILABLE_FOR_REQUEST' && !v.registration_number
              ? 'REGISTRATION_REQUIRED'
              : result.status,
          occupiedEnd:
            result.status === 'AVAILABLE_FOR_REQUEST'
              ? result.occupiedEnd
              : null,
        };
      }),
    );
    const chosen = vehicles.find(
      (v) => v.id === selectedVehicle && v.status === 'AVAILABLE_FOR_REQUEST',
    );
    const occupiedEnd =
      chosen && 'occupiedEnd' in chosen ? chosen.occupiedEnd : null;
    return {
      vehicles,
      drivers: occupiedEnd
        ? await driverAvailability(
            db,
            booking.requested_start,
            occupiedEnd,
            id.data,
          )
        : [],
    };
  });
}
