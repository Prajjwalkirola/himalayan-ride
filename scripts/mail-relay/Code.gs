// Laadli Travels outbound-only relay. Deploy as the business mailbox owner.
// Set MAIL_RELAY_SECRET (64 random hex characters) in Script Properties.
// No customer data, credentials, or message bodies are written to logs or properties.
const LEDGER_PREFIX = 'mail:';
const LEDGER_LIFETIME = 30 * 86400;
const MAX_CLOCK_SKEW = 300;

function reply_(id, status) {
  return ContentService.createTextOutput(
    JSON.stringify({ id, status }),
  ).setMimeType(ContentService.MimeType.JSON);
}

function hex_(bytes) {
  return bytes
    .map((byte) => ('0' + ((byte + 256) % 256).toString(16)).slice(-2))
    .join('');
}

function equal_(a, b) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function header_(value, limit) {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit)
    return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) return false;
  }
  return true;
}

function validMail_(msg) {
  if (
    !msg ||
    typeof msg !== 'object' ||
    !/^[a-f0-9]{64}$/.test(msg.id) ||
    !header_(msg.to, 254) ||
    !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(msg.to) ||
    !header_(msg.subject, 200) ||
    typeof msg.text !== 'string' ||
    msg.text.length > 40000
  )
    return false;
  if (
    msg.html !== undefined &&
    (typeof msg.html !== 'string' || msg.html.length > 100000)
  )
    return false;
  if (
    msg.replyTo !== undefined &&
    (!header_(msg.replyTo, 254) ||
      !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(msg.replyTo))
  )
    return false;
  if (msg.inlineLogo !== undefined) {
    const logo = msg.inlineLogo;
    if (
      !msg.html ||
      !logo ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(logo.cid) ||
      typeof logo.base64 !== 'string' ||
      logo.base64.length > 40000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(logo.base64)
    )
      return false;
  }
  return Object.keys(msg).every((k) =>
    ['id', 'to', 'subject', 'text', 'html', 'inlineLogo', 'replyTo'].includes(
      k,
    ),
  );
}

// Keep at most 30 days of event IDs and outcomes. The Worker retries over a
// much shorter window. Never delete ledger markers to force a retry.
function prune_(properties, now) {
  const last = Number(properties.getProperty('MAIL_RELAY_PRUNED_AT') || 0);
  if (now - last < 86400) return;
  const entries = properties.getProperties();
  for (const key of Object.keys(entries)) {
    if (!key.startsWith(LEDGER_PREFIX)) continue;
    const stamp = Number(entries[key].split(':')[1]);
    if (stamp > 0 && now - stamp > LEDGER_LIFETIME)
      properties.deleteProperty(key);
  }
  properties.setProperty('MAIL_RELAY_PRUNED_AT', String(now));
}

// Run this once from the Apps Script editor to grant the send-only permission.
// It does NOT send an email. The result is the remaining recipient quota.
function authorizeMailer() {
  return MailApp.getRemainingDailyQuota();
}

function doGet() {
  return reply_('', 'METHOD_NOT_ALLOWED');
}

function doPost(e) {
  let id = '';
  let lock;
  let locked = false;
  let claimed = false;
  try {
    const body = e && e.postData && e.postData.contents;
    if (typeof body !== 'string' || body.length > 250000)
      return reply_('', 'INVALID');
    const envelope = JSON.parse(body);
    const now = Math.floor(Date.now() / 1000);
    if (
      !envelope ||
      !Number.isSafeInteger(envelope.ts) ||
      Math.abs(now - envelope.ts) > MAX_CLOCK_SKEW ||
      typeof envelope.payload !== 'string' ||
      envelope.payload.length > 160000 ||
      typeof envelope.signature !== 'string' ||
      !/^[a-f0-9]{64}$/.test(envelope.signature)
    )
      return reply_('', 'INVALID');

    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('MAIL_RELAY_SECRET');
    if (!secret || !/^[a-f0-9]{64}$/i.test(secret))
      return reply_('', 'INVALID');
    const expected = hex_(
      Utilities.computeHmacSha256Signature(
        'v1\n' + envelope.ts + '\n' + envelope.payload,
        secret,
        Utilities.Charset.UTF_8,
      ),
    );
    if (!equal_(envelope.signature, expected)) return reply_('', 'INVALID');

    const msg = JSON.parse(envelope.payload);
    if (!validMail_(msg))
      return reply_(
        msg && typeof msg.id === 'string' && /^[a-f0-9]{64}$/.test(msg.id)
          ? msg.id
          : '',
        'INVALID',
      );
    id = msg.id;
    lock = LockService.getScriptLock();
    locked = lock.tryLock(3000);
    if (!locked) return reply_(id, 'RETRY');
    const key = LEDGER_PREFIX + id;
    const previous = properties.getProperty(key);
    if (previous) {
      return reply_(
        id,
        previous.startsWith('SENT:') ? 'ALREADY_SENT' : 'UNCERTAIN',
      );
    }
    prune_(properties, now);
    if (MailApp.getRemainingDailyQuota() < 1) return reply_(id, 'QUOTA');

    const options = {
      to: msg.to,
      subject: msg.subject,
      body: msg.text,
      name: 'Laadli Travels | Reservations',
    };
    if (msg.replyTo) options.replyTo = msg.replyTo;
    if (msg.html) options.htmlBody = msg.html;
    if (msg.inlineLogo) {
      const bytes = Utilities.base64Decode(msg.inlineLogo.base64);
      if (bytes.length < 8 || hex_(bytes.slice(0, 8)) !== '89504e470d0a1a0a')
        return reply_(id, 'INVALID');
      options.inlineImages = {};
      options.inlineImages[msg.inlineLogo.cid] = Utilities.newBlob(
        bytes,
        'image/png',
        'email-brand.png',
      );
    }

    // A durable claim BEFORE the external send avoids automatic duplicate mail
    // after interrupted invocations. A failed/unknown send needs operator review.
    properties.setProperty(key, 'CLAIMED:' + now);
    claimed = true;
    MailApp.sendEmail(options);
    properties.setProperty(key, 'SENT:' + now);
    return reply_(id, 'SENT');
  } catch (_) {
    return reply_(id, claimed ? 'UNCERTAIN' : 'RETRY');
  } finally {
    if (locked) lock.releaseLock();
  }
}
