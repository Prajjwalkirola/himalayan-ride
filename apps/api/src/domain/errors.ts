const errors = {
  INVALID_CONFIGURATION: 'Business or vehicle configuration is incomplete.',
  DRIVER_CONFLICT:
    'The driver is reserved, on a trip or blocked during this interval.',
  DRIVER_UNAVAILABLE: 'Select an active driver.',
  REGISTRATION_REQUIRED:
    'Record the vehicle registration number in Vehicles first.',
  INVALID_INPUT: 'The supplied details are invalid.',
  INVALID_OWNER: 'An active owner is required.',
  CAPACITY_UNCONFIRMED: 'Passenger capacity has not been verified.',
  CAPACITY_EXCEEDED: 'Passenger count exceeds the verified capacity.',
  INVALID_PASSENGERS: 'The passenger count is invalid.',
  INVALID_TIME_RANGE: 'The trip interval is invalid.',
  REPOSITIONING_REQUIRED: 'Repositioning time must be confirmed.',
  RESERVATION_CONFLICT:
    'The vehicle is already occupied during the requested interval.',
  COMPLETION_CONFLICT:
    'The actual completion and buffer overlap another vehicle reservation. Resolve that booking or block before recording completion.',
  INVALID_RESERVATION: 'The reservation cannot be applied.',
  CONFIRMATION_REQUIRES_RESERVATION:
    'Confirmation requires an active reservation.',
  INVALID_BOOKING_TRANSITION: 'The booking status cannot make that transition.',
  INVALID_QUOTATION: 'The quotation cannot be used for this operation.',
  EXPIRED_QUOTATION: 'The quotation has expired.',
  INVALID_PAYMENT: 'The offline payment record is invalid.',
  IDEMPOTENCY_CONFLICT:
    'The operation key was already used with different details.',
  IDEMPOTENCY_EXPIRED: 'The operation key has expired.',
  MISSING_RECORD: 'The requested record is unavailable.',
  DATABASE_UNAVAILABLE: 'The operation is temporarily unavailable.',
  CONSTRAINT_REJECTED: 'The supplied details could not be saved.',
  CONCURRENCY_CONFLICT: 'The record has changed since it was read.',
} as const;

export type DomainCode = keyof typeof errors;

export class DomainError extends Error {
  constructor(readonly code: DomainCode) {
    super(errors[code]);
    this.name = 'DomainError';
  }
}

export function domainError(error: unknown): DomainError {
  if (error instanceof DomainError) return error;
  let current = error;
  for (let depth = 0; current instanceof Error && depth < 4; depth++) {
    const marker = /\bHR_([A-Z_]+)\b/.exec(current.message)?.[1];
    if (marker && Object.hasOwn(errors, marker))
      return new DomainError(marker as DomainCode);
    if (/constraint failed|SQLITE_CONSTRAINT/i.test(current.message)) {
      return new DomainError('CONSTRAINT_REJECTED');
    }
    current = current.cause;
  }
  return new DomainError('DATABASE_UNAVAILABLE');
}

export async function readOrWrite<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw domainError(error);
  }
}

export function utcNow(): number {
  return Math.floor(Date.now() / 1000);
}
