// Explicit, one-email smoke test. The same signed request is replayed once to
// confirm deduplication. Never log the deployment URL, shared secret or payload.
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const url = process.env.APPS_SCRIPT_MAIL_URL ?? '';
const secret = process.env.APPS_SCRIPT_MAIL_SECRET ?? '';
const to = process.argv[2] ?? '';
if (
  !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(
    url,
  ) ||
  !/^[a-f0-9]{64}$/i.test(secret) ||
  !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to) ||
  process.argv[3] !== '--send'
) {
  console.error(
    'Configure APPS_SCRIPT_MAIL_URL and APPS_SCRIPT_MAIL_SECRET; specify your own test email and --send.',
  );
  process.exit(1);
}
const id = randomBytes(32).toString('hex');
const payload = JSON.stringify({
  id,
  to,
  subject: 'Laadli Travels - email setup test',
  text: 'This is a delivery test, not a booking or quotation.',
  html: '<h2>Laadli Travels</h2><img src="cid:laadli-brand" width="72" alt="Laadli Travels"><p>This is a delivery test, not a booking or quotation.</p>',
  inlineLogo: {
    cid: 'laadli-brand',
    base64: readFileSync(
      new URL('../../apps/web/public/images/email-brand.png', import.meta.url),
    ).toString('base64'),
  },
});
async function send() {
  const ts = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret)
    .update(`v1\n${ts}\n${payload}`)
    .digest('hex');
  let response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload, ts, signature }),
    redirect: 'manual',
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 302 || response.status === 303) {
    const location = new URL(response.headers.get('Location') ?? '');
    if (
      location.origin !== 'https://script.googleusercontent.com' ||
      location.username ||
      location.password
    )
      throw Error('Unexpected redirect');
    response = await fetch(location, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  }
  if (!response.ok) throw Error('Provider error');
  const result = await response.json();
  if (result.id !== id) throw Error('Invalid acknowledgement');
  if (!['SENT', 'ALREADY_SENT'].includes(result.status)) {
    const known = ['QUOTA', 'UNCERTAIN', 'INVALID', 'RETRY'];
    console.error(
      'Relay result:',
      known.includes(result.status) ? result.status : 'UNKNOWN',
    );
    throw Error('Delivery not confirmed');
  }
  return result.status;
}
try {
  const first = await send();
  console.log('Initial delivery:', first);
  const second = await send();
  if (second !== 'ALREADY_SENT') throw Error('Replay was not suppressed');
  console.log(
    'Repeat request:',
    second,
    '(one email only). Check your inbox and spam.',
  );
} catch {
  console.error(
    'Test could not be verified. Check the mailbox and Apps Script executions before repeating; the first request may have sent.',
  );
  process.exitCode = 1;
}
