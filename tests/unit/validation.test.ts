import { afterEach, describe, expect, it, vi } from 'vitest';
import { businessDate, tripDraftSchema } from '../../packages/validation/src';

const valid = {
  pickup: 'Hotel near Bhimtal',
  destination: 'Mukteshwar',
  date: '2027-01-02',
  passengers: '3',
};

afterEach(() => vi.useRealTimers());

describe('trip drafts', () => {
  it('computes the India date when UTC is still on the previous day', () => {
    expect(businessDate(new Date('2027-01-01T18:29:59Z'))).toBe('2027-01-01');
    expect(businessDate(new Date('2027-01-01T18:30:00Z'))).toBe('2027-01-02');
  });

  it('preserves custom locations and accepts the business day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T18:30:00Z'));
    expect(
      tripDraftSchema.parse({ ...valid, pickup: '  ' + valid.pickup }),
    ).toEqual(valid);
  });

  it.each([
    { date: '2027-01-01' },
    { date: '2027-02-29' },
    { date: '2027-01-02T12:00:00Z' },
    { passengers: '0' },
    { passengers: '1.5' },
    { passengers: '1000' },
    { pickup: '   ' },
    { destination: 'x'.repeat(121) },
    { email: 'secret@example.test' },
  ])('rejects invalid draft values %o', (values) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T18:30:00Z'));
    expect(tripDraftSchema.safeParse({ ...valid, ...values }).success).toBe(
      false,
    );
  });
});
