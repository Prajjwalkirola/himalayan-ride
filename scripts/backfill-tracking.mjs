import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHmac, createHash } from 'node:crypto';
import { resolve } from 'node:path';

const api = resolve('apps/api');

const config = readFileSync(
  resolve(api, '.dev.vars'),
  'utf8'
);

const match = config.match(
  /^\s*CUSTOMER_TRACKING_SECRET\s*=\s*["']?([a-f0-9]{64})["']?\s*$/m
);

if (!match) {
  throw new Error('Invalid tracking configuration');
}

const secret = match[1];

const input = resolve(api, 'tracking-backfill-input.json');
const output = resolve(api, 'tracking-backfill.local.sql');

if (!existsSync(input)) {
  throw new Error('Booking export is missing');
}

const data = JSON.parse(readFileSync(input, 'utf8'));
const rows = data.flatMap(item => item.results ?? []);

const PERIOD = 30 * 24 * 60 * 60;

const statements = [];

for (const booking of rows) {

  if (!/^HR-[A-F0-9]{24}$/.test(booking.public_reference)) {
    throw new Error('Invalid booking reference');
  }

  const token = createHmac('sha256', secret)
    .update('tracking:v1:' + booking.public_reference)
    .digest('hex');

  const hash = createHash('sha256')
    .update(token)
    .digest('hex');

  const expiry = Math.min(
    (booking.terminal_at ?? booking.requested_end) + PERIOD,
    booking.retention_eligible_at ?? Number.MAX_SAFE_INTEGER
  );

  if (
    !Number.isSafeInteger(expiry) ||
    expiry <= booking.created_at ||
    expiry > 253402300799
  ) {
    throw new Error('Invalid tracking expiry');
  }

  statements.push(`
UPDATE bookings
SET tracking_token_hash = '${hash}',
    tracking_expires_at = ${expiry},
    version = version + 1,
    updated_at = MAX(updated_at, unixepoch())
WHERE public_reference = '${booking.public_reference}'
  AND tracking_token_hash IS NULL
  AND tracking_expires_at IS NULL;
`);
}

if (!statements.length) {
  console.log('No bookings require backfill.');
} else {
  writeFileSync(output, statements.join('\n'), {
    flag: 'wx'
  });

  console.log(
    `Prepared tracking updates for ${statements.length} bookings.`
  );
}