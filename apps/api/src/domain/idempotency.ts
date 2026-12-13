import {
  idempotencyKeySchema,
  secondsPerDay,
  timestampSchema,
} from '@himalayan/validation/reservation';
import { DomainError, domainError, readOrWrite } from './errors';

type Scope = 'BOOKING' | 'CONFIRMATION';
export interface WriteResult {
  id: string;
  replayed: boolean;
}

async function digest(input: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

// Callers supply normalized, ordered tuples. Persist only hashes and the resulting resource ID.
export async function idempotentWrite(
  db: D1Database,
  scope: Scope,
  key: string,
  request: readonly unknown[],
  now: number,
  prepare: (resourceId: string) => Promise<D1PreparedStatement[]>,
): Promise<WriteResult> {
  if (
    !idempotencyKeySchema.safeParse(key).success ||
    !timestampSchema.safeParse(now).success ||
    !timestampSchema.safeParse(now + secondsPerDay).success
  )
    throw new DomainError('INVALID_INPUT');
  const [keyHash, fingerprint] = await Promise.all([
    digest(key),
    digest(JSON.stringify(request)),
  ]);

  async function replay(): Promise<WriteResult | undefined> {
    const row = await readOrWrite(() =>
      db
        .prepare(
          'SELECT fingerprint, resource_id, expires_at, state FROM idempotency_keys WHERE scope = ? AND key_hash = ?',
        )
        .bind(scope, keyHash)
        .first<{
          fingerprint: string;
          resource_id: string;
          expires_at: number;
          state: string;
        }>(),
    );
    if (!row) return;
    if (row.expires_at <= now) throw new DomainError('IDEMPOTENCY_EXPIRED');
    if (row.fingerprint !== fingerprint)
      throw new DomainError('IDEMPOTENCY_CONFLICT');
    if (row.state !== 'COMPLETED')
      throw new DomainError('CONCURRENCY_CONFLICT');
    return { id: row.resource_id, replayed: true };
  }

  const prior = await replay();
  if (prior) return prior;
  const id = crypto.randomUUID();
  try {
    const statements = await prepare(id);
    await db.batch([
      db
        .prepare(
          'INSERT INTO idempotency_keys (scope,key_hash,fingerprint,resource_id,created_at,expires_at) VALUES (?,?,?,?,?,?)',
        )
        .bind(scope, keyHash, fingerprint, id, now, now + secondsPerDay),
      ...statements,
    ]);
    return { id, replayed: false };
  } catch (error) {
    // A competing writer may have committed between the optimistic read and this batch.
    const winner = await replay();
    if (winner) return winner;
    throw domainError(error);
  }
}
