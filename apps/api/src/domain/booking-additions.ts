const requestIdPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const activeStatuses = ['PENDING', 'QUOTED', 'CONFIRMED'];
const maxRequests = 10;

export function canRequestAddition(
  status: string,
  start: number,
  count: number,
  now: number,
) {
  return activeStatuses.includes(status) && start > now && count < maxRequests;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (
    text.length < 3 ||
    Array.from(text).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    )
  )
    return null;
  return text;
}

export async function bookingAdditions(db: D1Database, bookingId: string) {
  const rows = await db
    .prepare(
      'SELECT id,details,status,created_at,owner_response,reviewed_at FROM booking_additions WHERE booking_id=? ORDER BY created_at DESC,id DESC LIMIT 10',
    )
    .bind(bookingId)
    .all();
  return rows.results;
}

// Called only after customerRequest verifies the scoped tracking credential.
// Repeat the authorization/eligibility conditions within the atomic insert.
export async function requestBookingAddition(
  db: D1Database,
  bookingId: string,
  tokenHash: string,
  input: Record<string, unknown>,
) {
  const details = cleanText(input.details);
  const id = input.requestId;
  if (!details || typeof id !== 'string' || !requestIdPattern.test(id)) {
    return {
      status: 400 as const,
      error: 'Enter an addition between 3 and 500 characters.',
    };
  }
  const changed = await db
    .prepare(
      `INSERT INTO booking_additions(booking_id,id,details)
     SELECT b.id,?,? FROM bookings b
     WHERE b.id=? AND b.tracking_token_hash=?
       AND b.tracking_expires_at>unixepoch()
       AND coalesce(b.terminal_at,b.requested_end)+2592000>unixepoch()
       AND (b.retention_eligible_at IS NULL OR b.retention_eligible_at>unixepoch())
       AND b.status IN ('PENDING','QUOTED','CONFIRMED')
       AND b.requested_start>unixepoch()
       AND (SELECT COUNT(*) FROM booking_additions WHERE booking_id=b.id)<10
     ON CONFLICT(booking_id,id) DO NOTHING RETURNING id`,
    )
    .bind(id.toLowerCase(), details, bookingId, tokenHash)
    .first();
  if (changed) return { status: 200 as const, queued: true };

  // A retry of the identical request is not a second addition/email.
  const previous = await db
    .prepare(
      'SELECT details FROM booking_additions WHERE booking_id=? AND id=?',
    )
    .bind(bookingId, id.toLowerCase())
    .first<string>('details');
  if (previous === details) return { status: 200 as const, queued: false };
  return {
    status: 409 as const,
    error:
      'This booking cannot receive another addition now. Contact the owner.',
  };
}

export async function ownerBookingAdditions(db: D1Database) {
  const rows = await db
    .prepare(
      `
    SELECT a.booking_id,a.id,a.details,a.status,a.created_at,a.owner_response,a.reviewed_at,a.mail_status,
      b.public_reference,b.status AS booking_status,b.pickup,b.destination
    FROM booking_additions a JOIN bookings b ON b.id=a.booking_id
    WHERE b.retention_eligible_at IS NULL OR b.retention_eligible_at>unixepoch()
    ORDER BY CASE WHEN a.status='PENDING' THEN 0 ELSE 1 END,a.created_at DESC LIMIT 200
  `,
    )
    .all();
  return rows.results;
}

export async function reviewBookingAddition(
  db: D1Database,
  input: Record<string, unknown>,
) {
  const response = cleanText(input.response);
  const { bookingId, id, status } = input;
  if (
    typeof bookingId !== 'string' ||
    bookingId.length > 100 ||
    typeof id !== 'string' ||
    !requestIdPattern.test(id) ||
    (status !== 'REVIEWED' && status !== 'DECLINED') ||
    !response
  )
    return false;
  const row = await db
    .prepare(
      `
    UPDATE booking_additions SET status=?,owner_response=?,reviewed_at=unixepoch()
      WHERE booking_id=? AND id=? AND status='PENDING'
      AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=booking_id
        AND (b.retention_eligible_at IS NULL OR b.retention_eligible_at>unixepoch()))
      RETURNING id`,
    )
    .bind(status, response, bookingId, id.toLowerCase())
    .first();
  return !!row;
}
