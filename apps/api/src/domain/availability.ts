import {
  effectiveEnd,
  idSchema,
  intervalSchema,
  passengerSchema,
  policySchema,
  durationSchema,
} from '@himalayan/validation/reservation';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import {
  businessSettings,
  vehicles,
  vehicleReservations,
} from '../database/schema';
import { DomainError, readOrWrite, utcNow } from './errors';

type FleetVehicle = typeof vehicles.$inferSelect;

const policyColumns = {
  businessName: businessSettings.businessName,
  timezone: businessSettings.timezone,
  currency: businessSettings.currency,
  defaultTurnaroundMinutes: businessSettings.defaultTurnaroundMinutes,
  retentionDays: businessSettings.retentionDays,
  bookingApproval: businessSettings.bookingApproval,
  pricingMode: businessSettings.pricingMode,
  advancePaymentMode: businessSettings.advancePaymentMode,
  publicBookingEnabled: businessSettings.publicBookingEnabled,
  configurationReady: businessSettings.configurationReady,
};

function validatedPolicy(row: unknown) {
  const result = policySchema.safeParse(row);
  if (!result.success) throw new DomainError('INVALID_CONFIGURATION');
  return result.data;
}

export async function getPolicy(db: D1Database) {
  return readOrWrite(async () => {
    const row = await drizzle(db)
      .select(policyColumns)
      .from(businessSettings)
      .where(eq(businessSettings.id, 1))
      .get();
    return validatedPolicy(row);
  });
}

export function validateCapacity(
  vehicle: Pick<
    FleetVehicle,
    | 'status'
    | 'capacityStatus'
    | 'passengerCapacity'
    | 'registeredSeats'
    | 'manufacturer'
  >,
  passengers: number,
): void {
  if (!passengerSchema.safeParse(passengers).success)
    throw new DomainError('INVALID_PASSENGERS');
  if (vehicle.status !== 'ACTIVE')
    throw new DomainError('INVALID_CONFIGURATION');
  if (
    vehicle.capacityStatus !== 'VERIFIED' ||
    vehicle.passengerCapacity === null ||
    !passengerSchema.safeParse(vehicle.passengerCapacity).success ||
    vehicle.registeredSeats !== vehicle.passengerCapacity + 1 ||
    !vehicle.manufacturer
  ) {
    throw new DomainError('CAPACITY_UNCONFIRMED');
  }
  if (passengers > vehicle.passengerCapacity)
    throw new DomainError('CAPACITY_EXCEEDED');
}

export interface TripInterval {
  vehicleId: string;
  start: number;
  serviceEnd: number;
  passengers: number;
  repositionMinutes: number | null;
}

export async function planTrip(db: D1Database, input: TripInterval) {
  if (!idSchema.safeParse(input.vehicleId).success)
    throw new DomainError('INVALID_INPUT');
  if (
    !intervalSchema.safeParse({ start: input.start, end: input.serviceEnd })
      .success
  ) {
    throw new DomainError('INVALID_TIME_RANGE');
  }
  if (!passengerSchema.safeParse(input.passengers).success)
    throw new DomainError('INVALID_PASSENGERS');
  return readOrWrite(async () => {
    const result = await drizzle(db)
      .select({
        policy: policyColumns,
        vehicle: {
          id: vehicles.id,
          status: vehicles.status,
          manufacturer: vehicles.manufacturer,
          registeredSeats: vehicles.registeredSeats,
          passengerCapacity: vehicles.passengerCapacity,
          capacityStatus: vehicles.capacityStatus,
          turnaroundMinutes: vehicles.turnaroundMinutes,
        },
      })
      .from(businessSettings)
      .leftJoin(vehicles, eq(vehicles.id, input.vehicleId))
      .where(eq(businessSettings.id, 1))
      .get();
    const policy = validatedPolicy(result?.policy);
    const vehicle = result?.vehicle;
    if (!policy.configurationReady)
      throw new DomainError('INVALID_CONFIGURATION');
    if (!vehicle) throw new DomainError('MISSING_RECORD');
    validateCapacity(vehicle, input.passengers);
    if (input.repositionMinutes === null)
      throw new DomainError('REPOSITIONING_REQUIRED');
    if (!durationSchema.safeParse(input.repositionMinutes).success)
      throw new DomainError('INVALID_TIME_RANGE');
    const turnaroundMinutes =
      vehicle.turnaroundMinutes ?? policy.defaultTurnaroundMinutes;
    try {
      return {
        turnaroundMinutes,
        repositionMinutes: input.repositionMinutes,
        occupiedEnd: effectiveEnd(
          input.start,
          input.serviceEnd,
          input.repositionMinutes,
          turnaroundMinutes,
        ),
      };
    } catch {
      throw new DomainError('INVALID_TIME_RANGE');
    }
  });
}

type AdvisoryStatus =
  | 'UNAVAILABLE'
  | 'CAPACITY_UNCONFIRMED'
  | 'CAPACITY_EXCEEDED'
  | 'CONFIGURATION_REQUIRED'
  | 'INVALID_TIME_RANGE'
  | 'INVALID_PASSENGERS'
  | 'REPOSITIONING_REQUIRED';
export type Availability =
  | { status: 'AVAILABLE_FOR_REQUEST'; occupiedEnd: number }
  | { status: AdvisoryStatus };

export async function checkAvailability(
  db: D1Database,
  input: TripInterval,
): Promise<Availability> {
  if (input.start < utcNow()) return { status: 'INVALID_TIME_RANGE' };
  try {
    const plan = await planTrip(db, input);
    const conflict = await readOrWrite(() =>
      drizzle(db)
        .select({ id: vehicleReservations.id })
        .from(vehicleReservations)
        .where(
          and(
            eq(vehicleReservations.vehicleId, input.vehicleId),
            sql`${vehicleReservations.status} = 'ACTIVE'`,
            gt(vehicleReservations.occupiedEnd, input.start),
            lt(vehicleReservations.occupiedStart, plan.occupiedEnd),
          ),
        )
        .limit(1)
        .get(),
    );
    return conflict
      ? { status: 'UNAVAILABLE' }
      : { status: 'AVAILABLE_FOR_REQUEST', occupiedEnd: plan.occupiedEnd };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    switch (error.code) {
      case 'CAPACITY_UNCONFIRMED':
      case 'CAPACITY_EXCEEDED':
      case 'INVALID_PASSENGERS':
      case 'INVALID_TIME_RANGE':
      case 'REPOSITIONING_REQUIRED':
        return { status: error.code };
      case 'INVALID_CONFIGURATION':
        return { status: 'CONFIGURATION_REQUIRED' };
      case 'MISSING_RECORD':
        return { status: 'UNAVAILABLE' };
      default:
        throw error;
    }
  }
}

export async function getPublicVehicle(db: D1Database, id: string) {
  return readOrWrite(async () => {
    const vehicle = await drizzle(db)
      .select({
        id: vehicles.id,
        displayName: vehicles.displayName,
        manufacturer: vehicles.manufacturer,
        model: vehicles.model,
        modelYear: vehicles.modelYear,
        description: vehicles.publicDescription,
        passengerCapacity: vehicles.passengerCapacity,
        capacityStatus: vehicles.capacityStatus,
      })
      .from(vehicles)
      .where(and(eq(vehicles.id, id), eq(vehicles.status, 'ACTIVE')))
      .get();
    if (!vehicle) return undefined;
    const { capacityStatus, passengerCapacity, ...publicFields } = vehicle;
    return {
      ...publicFields,
      passengerCapacity:
        capacityStatus === 'VERIFIED' ? passengerCapacity : null,
    };
  });
}
