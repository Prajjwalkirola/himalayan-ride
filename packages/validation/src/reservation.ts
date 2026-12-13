import { z } from 'zod';
import { businessTimezone } from './index';

export const bookingStates = [
  'PENDING',
  'QUOTED',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
] as const;
export const terminalStates = [
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
] as const;
export const bookingTripTypes = [
  'ONE_WAY',
  'ROUND_TRIP',
  'LOCAL_SIGHTSEEING',
  'AIRPORT_TRANSFER',
  'RAILWAY_TRANSFER',
  'CUSTOM_TOUR',
] as const;
export const vehicleStates = [
  'DRAFT',
  'ACTIVE',
  'INACTIVE',
  'MAINTENANCE',
  'RETIRED',
] as const;
export const capacityStates = ['UNKNOWN', 'UNVERIFIED', 'VERIFIED'] as const;
export const quotationStates = [
  'DRAFT',
  'ISSUED',
  'ACCEPTED',
  'DECLINED',
  'EXPIRED',
  'SUPERSEDED',
] as const;
export const occupancyCategories = [
  'WEBSITE',
  'PHONE',
  'WHATSAPP',
  'MAINTENANCE',
  'OWNER_BLOCK',
] as const;
export const actorCategories = ['SYSTEM', 'OWNER', 'CUSTOMER'] as const;
export const paymentMethods = [
  'CASH',
  'UPI',
  'BANK_TRANSFER',
  'OTHER',
] as const;
export const paymentKinds = ['RECEIPT', 'REFUND', 'REVERSAL'] as const;

export const defaultPolicy = {
  businessName: 'Himalayan Ride',
  timezone: businessTimezone,
  currency: 'INR',
  defaultTurnaroundMinutes: 60,
  retentionDays: 365,
  bookingApproval: 'OWNER',
  pricingMode: 'QUOTATION',
  advancePaymentMode: 'OFFLINE',
  publicBookingEnabled: false,
  configurationReady: false,
} as const;

export const maxTimestamp = 253402300799;
export const maxIntervalMinutes = 10080;
export const maxRetentionDays = 36500;
export const maxPassengers = 999;
export const secondsPerDay = 86400;
export const maxPaise = Number.MAX_SAFE_INTEGER;

export const idSchema = z.string().trim().min(1).max(96);
export const timestampSchema = z.int().min(0).max(maxTimestamp);
export const durationSchema = z.int().min(0).max(maxIntervalMinutes);
export const passengerSchema = z.int().min(1).max(maxPassengers);
export const paiseSchema = z.int().min(0).max(maxPaise);
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const idempotencyKeySchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);

function singleLine(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);
}

export const reasonSchema = singleLine(1, 240);
export const policySchema = z
  .strictObject({
    businessName: singleLine(2, 120),
    timezone: z.literal(defaultPolicy.timezone),
    currency: z.literal(defaultPolicy.currency),
    defaultTurnaroundMinutes: durationSchema,
    retentionDays: z.int().min(1).max(maxRetentionDays),
    bookingApproval: z.literal(defaultPolicy.bookingApproval),
    pricingMode: z.literal(defaultPolicy.pricingMode),
    advancePaymentMode: z.literal(defaultPolicy.advancePaymentMode),
    publicBookingEnabled: z.boolean(),
    configurationReady: z.boolean(),
  })
  .refine((p) => !p.publicBookingEnabled || p.configurationReady);

export const intervalSchema = z
  .strictObject({
    start: timestampSchema,
    end: timestampSchema,
  })
  .refine(({ start, end }) => end > start);

export const bookingInputSchema = z
  .strictObject({
    customerName: singleLine(2, 120),
    customerPhone: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/),
    customerEmail: z.email().max(254).optional(),
    pickup: singleLine(2, 160),
    destination: singleLine(2, 160),
    tripType: z.enum(bookingTripTypes),
    requestedStart: timestampSchema,
    requestedEnd: timestampSchema,
    passengers: passengerSchema,
    specialRequirements: singleLine(1, 500).optional(),
    privacyAcknowledgedAt: timestampSchema,
    privacyPolicyVersion: singleLine(1, 32),
  })
  .refine((b) => b.requestedEnd > b.requestedStart);

export const quoteAmountsSchema = z
  .strictObject({
    basePaise: paiseSchema,
    chargesPaise: paiseSchema,
    discountPaise: paiseSchema,
    totalPaise: paiseSchema,
    advancePaise: paiseSchema.nullable(),
  })
  .refine(
    (q) =>
      BigInt(q.basePaise) + BigInt(q.chargesPaise) - BigInt(q.discountPaise) ===
        BigInt(q.totalPaise) &&
      (q.advancePaise === null || q.advancePaise <= q.totalPaise),
  );

export const ownerApprovalSchema = z.strictObject({ ownerId: idSchema });

const transitions = {
  PENDING: ['QUOTED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  QUOTED: ['CONFIRMED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: [],
} satisfies Record<BookingState, BookingState[]>;

export type BookingState = (typeof bookingStates)[number];
export type Policy = z.infer<typeof policySchema>;

export function canTransition(from: BookingState, to: BookingState): boolean {
  const allowed: readonly BookingState[] = transitions[from];
  return allowed.includes(to);
}

export function terminalRetentionAt(
  state: BookingState,
  terminalAt: number,
  retentionDays: number,
): number | null {
  if (!(terminalStates as readonly BookingState[]).includes(state)) return null;
  if (
    !timestampSchema.safeParse(terminalAt).success ||
    !z.int().min(1).max(maxRetentionDays).safeParse(retentionDays).success
  ) {
    throw new RangeError('Invalid retention inputs.');
  }
  return timestampSchema.parse(terminalAt + retentionDays * secondsPerDay);
}

export function effectiveEnd(
  start: number,
  serviceEnd: number,
  repositionMinutes: number,
  turnaroundMinutes: number,
): number {
  intervalSchema.parse({ start, end: serviceEnd });
  durationSchema.parse(repositionMinutes);
  durationSchema.parse(turnaroundMinutes);
  return timestampSchema.parse(
    serviceEnd + 60 * (repositionMinutes + turnaroundMinutes),
  );
}

export function parseKolkataTime(value: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match || !z.iso.date().safeParse(match[1]).success) {
    throw new RangeError('Enter a valid local date and time.');
  }
  return timestampSchema.parse(Date.parse(value + ':00+05:30') / 1000);
}
