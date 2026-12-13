import type { MailBindings } from './notifications';

const TRACKING_PERIOD = 30 * 24 * 60 * 60;

export function trackingConfigured(env: MailBindings): boolean {
  return /^[a-f0-9]{64}$/.test(
    env.CUSTOMER_TRACKING_SECRET ?? ''
  );
}

export async function hashTrackingToken(
  token: string
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token)
  );

  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function secureEqual(
  first: string,
  second: string
): boolean {
  if (first.length !== second.length) return false;

  let difference = 0;

  for (let i = 0; i < first.length; i++) {
    difference |=
      first.charCodeAt(i) ^ second.charCodeAt(i);
  }

  return difference === 0;
}

export interface TrackingRecord {
  created_at: number;
  requested_end: number;
  terminal_at: number | null;
  retention_eligible_at: number | null;
  tracking_expires_at: number | null;
  tracking_token_hash: string | null;
}

export function trackingExpiry(
  booking: TrackingRecord
): number {
  const lifecycleExpiry =
    (booking.terminal_at ?? booking.requested_end)
    + TRACKING_PERIOD;

  return Math.min(
    lifecycleExpiry,
    booking.retention_eligible_at
      ?? Number.MAX_SAFE_INTEGER,
    booking.tracking_expires_at
      ?? Number.MAX_SAFE_INTEGER
  );
}

export async function validateStoredTracking(
  booking: TrackingRecord,
  token: string,
  now = Math.floor(Date.now() / 1000)
): Promise<boolean> {

  if (!/^[a-f0-9]{64}$/.test(token)) {
    return false;
  }

  if (trackingExpiry(booking) <= now) {
    return false;
  }

  if (!booking.tracking_token_hash) {
    return false;
  }

  const digest = await hashTrackingToken(token);

  return secureEqual(
    digest,
    booking.tracking_token_hash
  );
}