import {
  idSchema,
  paiseSchema,
  paymentKinds,
  paymentMethods,
} from '@himalayan/validation/reservation';
import { DomainError, readOrWrite, utcNow } from './errors';

export async function recordOfflinePayment(
  db: D1Database,
  input: {
    bookingId: string;
    ownerId: string;
    kind: (typeof paymentKinds)[number];
    amountPaise: number;
    method: (typeof paymentMethods)[number];
    originalReceiptId?: string;
    reference?: string;
  },
) {
  if (
    ![input.bookingId, input.ownerId].every(
      (id) => idSchema.safeParse(id).success,
    ) ||
    !paymentMethods.includes(input.method) ||
    !paymentKinds.includes(input.kind) ||
    !paiseSchema.safeParse(input.amountPaise).success ||
    input.amountPaise === 0 ||
    (input.originalReceiptId !== undefined &&
      !idSchema.safeParse(input.originalReceiptId).success) ||
    (input.reference !== undefined &&
      !/^[A-Za-z0-9_.-]{1,40}$/.test(input.reference))
  ) {
    throw new DomainError('INVALID_PAYMENT');
  }
  const id = crypto.randomUUID();
  await readOrWrite(() =>
    db
      .prepare(
        `
    INSERT INTO offline_payment_records (id, booking_id, owner_id, kind, original_receipt_id,
      amount_paise, method, reference, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        input.bookingId,
        input.ownerId,
        input.kind,
        input.originalReceiptId ?? null,
        input.amountPaise,
        input.method,
        input.reference ?? null,
        utcNow(),
      )
      .run(),
  );
  return id;
}

export type AdvanceStatus =
  | 'NOT_REQUESTED'
  | 'AWAITING_PAYMENT'
  | 'PARTIALLY_RECORDED'
  | 'FULLY_RECORDED'
  | 'REFUNDED_OR_REVERSED';

export async function getOfflineAdvanceStatus(
  db: D1Database,
  bookingId: string,
): Promise<{
  status: AdvanceStatus;
  recordedPaise: number;
  reversedPaise: number;
}> {
  const totals = await readOrWrite(() =>
    db
      .prepare(
        `
    SELECT coalesce(sum(CASE WHEN kind = 'RECEIPT' THEN amount_paise END),0) AS received,
           coalesce(sum(CASE WHEN kind <> 'RECEIPT' THEN amount_paise END),0) AS reversed,
           CASE
             WHEN b.status IN ('CONFIRMED','IN_PROGRESS','COMPLETED') THEN (
               SELECT q.advance_paise FROM vehicle_reservations r
               JOIN quotations q ON q.id = r.quotation_id WHERE r.booking_id = b.id
             )
             WHEN b.status IN ('PENDING','QUOTED') THEN (
               SELECT CASE WHEN q.status IN ('ISSUED','ACCEPTED') AND q.expires_at > unixepoch()
                           THEN q.advance_paise END
               FROM quotations q WHERE q.booking_id = b.id ORDER BY q.revision DESC LIMIT 1
             )
           END AS requested
    FROM bookings b LEFT JOIN offline_payment_records p ON p.booking_id = b.id
    WHERE b.id = ? GROUP BY b.id`,
      )
      .bind(bookingId)
      .first<{
        received: number;
        reversed: number;
        requested: number | null;
      }>(),
  );
  if (!totals) throw new DomainError('MISSING_RECORD');
  const recordedPaise = totals.received - totals.reversed;
  let status: AdvanceStatus = 'NOT_REQUESTED';
  if (totals.reversed > 0 && recordedPaise === 0)
    status = 'REFUNDED_OR_REVERSED';
  else if (totals.requested) {
    if (recordedPaise >= totals.requested) status = 'FULLY_RECORDED';
    else status = recordedPaise > 0 ? 'PARTIALLY_RECORDED' : 'AWAITING_PAYMENT';
  }
  return { status, recordedPaise, reversedPaise: totals.reversed };
}
