import { z } from 'zod';

export const businessTimezone = 'Asia/Kolkata';
export const tripDraftKey = 'himalayan-ride:trip-draft';

export const tripTypes = [
  ['one-way', 'One-way'],
  ['round-trip', 'Round trip'],
  ['sightseeing', 'Local sightseeing'],
  ['airport', 'Airport transfer'],
  ['railway', 'Railway transfer'],
  ['custom', 'Custom tour'],
] as const;

export function businessDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: businessTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

const location = z
  .string()
  .trim()
  .min(2, 'Enter at least two characters.')
  .max(120);

export const tripDraftSchema = z.strictObject({
  pickup: location,
  destination: location,
  date: z.iso
    .date()
    .refine((date) => date >= businessDate(), 'Choose today or a future date.'),
  passengers: z
    .string()
    .regex(/^[1-9]\d{0,2}$/, 'Enter a whole number of passengers.'),
});

export const promotionList = z.strictObject({
  revision: z.number().int().nonnegative(),
  slides: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(80),
        description: z.string().trim().min(1).max(160),
        cta: z.string().trim().min(1).max(22),
        href: z.string().max(300).startsWith('/'),
        image: z.string().max(200).startsWith('/'),
        active: z.boolean(),
      }),
    )
    .max(10),
});
export type Promotion = z.infer<typeof promotionList>['slides'][number];
