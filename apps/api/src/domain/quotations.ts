import {
  idSchema,
  quoteAmountsSchema,
  reasonSchema,
  timestampSchema,
} from '@himalayan/validation/reservation';
import { DomainError, readOrWrite, utcNow } from './errors';

export async function createQuotation(
  db: D1Database,
  bookingId: string,
  revision: number,
  expiry: number,
  amounts: unknown,
  now = utcNow(),
) {
  const parsed = quoteAmountsSchema.safeParse(amounts);
  if (
    !parsed.success ||
    !idSchema.safeParse(bookingId).success ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !timestampSchema.safeParse(expiry).success ||
    expiry <= now
  )
    throw new DomainError('INVALID_QUOTATION');
  const amount = parsed.data;
  const id = crypto.randomUUID();
  await readOrWrite(() =>
    db
      .prepare(
        `
    INSERT INTO quotations (id, booking_id, revision, base_paise, charges_paise, discount_paise,
      total_paise, advance_paise, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        bookingId,
        revision,
        amount.basePaise,
        amount.chargesPaise,
        amount.discountPaise,
        amount.totalPaise,
        amount.advancePaise,
        expiry,
        now,
      )
      .run(),
  );
  return id;
}

export async function issueQuotation(db: D1Database, id: string) {
  const result = await readOrWrite(() =>
    db
      .prepare(
        "UPDATE quotations SET status = 'ISSUED' WHERE id = ? AND status = 'DRAFT' RETURNING id",
      )
      .bind(id)
      .first<{ id: string }>(),
  );
  if (!result) throw new DomainError('INVALID_QUOTATION');
}

type Acceptance =
  { kind: 'CUSTOMER' } | { kind: 'OWNER'; ownerId: string; reason: string };

export async function acceptQuotation(
  db: D1Database,
  id: string,
  acceptance: Acceptance,
  now = utcNow(),
): Promise<void> {
  const owner = acceptance.kind === 'OWNER' ? acceptance.ownerId : null;
  const reason =
    acceptance.kind === 'OWNER'
      ? reasonSchema.safeParse(acceptance.reason)
      : null;
  if (
    !idSchema.safeParse(id).success ||
    !timestampSchema.safeParse(now).success ||
    (owner !== null && !idSchema.safeParse(owner).success) ||
    (reason !== null && !reason.success)
  ) {
    throw new DomainError('INVALID_INPUT');
  }
  const result = await readOrWrite(() =>
    db
      .prepare(
        `
    UPDATE quotations SET status = 'ACCEPTED', accepted_at = ?, acceptance_kind = ?, accepted_by = ?, acceptance_reason = ?
    WHERE id = ? AND status = 'ISSUED' RETURNING id`,
      )
      .bind(now, acceptance.kind, owner, reason?.data ?? null, id)
      .first<{ id: string }>(),
  );
  if (!result) throw new DomainError('INVALID_QUOTATION');
}
