import { describe, expect, it } from 'vitest';
import {
  canTransition,
  defaultPolicy,
  effectiveEnd,
  parseKolkataTime,
  policySchema,
  quoteAmountsSchema,
  terminalRetentionAt,
  bookingStates,
  type BookingState,
} from '../../packages/validation/src/reservation';

describe('reservation rules', () => {
  it('uses UTC seconds and adds repositioning and turnaround to the service end', () => {
    const start = parseKolkataTime('2030-01-02T09:00');
    const end = parseKolkataTime('2030-01-02T12:00');
    expect(new Date(start * 1000).toISOString()).toBe(
      '2030-01-02T03:30:00.000Z',
    );
    expect(effectiveEnd(start, end, 0, 60)).toBe(
      parseKolkataTime('2030-01-02T13:00'),
    );
    expect(effectiveEnd(start, end, 45, 60)).toBe(
      parseKolkataTime('2030-01-02T13:45'),
    );
    expect(() => parseKolkataTime('2030-02-30T25:00')).toThrow(RangeError);
    expect(() => effectiveEnd(start, start, 0, 60)).toThrow();
  });

  it('validates readiness, currency and turnaround settings', () => {
    expect(policySchema.parse(defaultPolicy)).toEqual(defaultPolicy);
    expect(
      policySchema.safeParse({ ...defaultPolicy, defaultTurnaroundMinutes: -1 })
        .success,
    ).toBe(false);
    expect(
      policySchema.safeParse({ ...defaultPolicy, currency: 'USD' }).success,
    ).toBe(false);
    expect(
      policySchema.safeParse({ ...defaultPolicy, publicBookingEnabled: true })
        .success,
    ).toBe(false);
  });

  const transitions: [BookingState, BookingState[]][] = [
    ['PENDING', ['QUOTED', 'REJECTED', 'CANCELLED', 'EXPIRED']],
    ['QUOTED', ['CONFIRMED', 'REJECTED', 'CANCELLED', 'EXPIRED']],
    ['CONFIRMED', ['IN_PROGRESS', 'CANCELLED']],
    ['IN_PROGRESS', ['COMPLETED']],
    ['COMPLETED', []],
    ['REJECTED', []],
    ['CANCELLED', []],
    ['EXPIRED', []],
  ];
  it.each(transitions)(
    'enforces exactly the approved transitions from %s',
    (from, allowed) => {
      expect(bookingStates.filter((to) => canTransition(from, to))).toEqual(
        bookingStates.filter((to) => allowed.includes(to)),
      );
    },
  );

  it.each(bookingStates)(
    'only assigns a retention cutoff to terminal status %s',
    (status) => {
      const cutoff = terminalRetentionAt(status, 1_900_000_000, 365);
      expect(cutoff).toBe(
        ['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(status)
          ? 1_900_000_000 + 365 * 86400
          : null,
      );
    },
  );

  it('uses safe integer arithmetic for paise totals and advance amounts', () => {
    const amount = {
      basePaise: Number.MAX_SAFE_INTEGER,
      chargesPaise: 2,
      discountPaise: 2,
      totalPaise: Number.MAX_SAFE_INTEGER,
      advancePaise: 1,
    };
    expect(quoteAmountsSchema.safeParse(amount).success).toBe(true);
    expect(
      quoteAmountsSchema.safeParse({ ...amount, chargesPaise: 3 }).success,
    ).toBe(false);
    expect(
      quoteAmountsSchema.safeParse({ ...amount, advancePaise: 0.12 }).success,
    ).toBe(false);
  });
});
