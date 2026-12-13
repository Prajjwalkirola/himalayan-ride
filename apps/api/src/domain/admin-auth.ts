import type { BookingBindings } from './public-booking';

import { secureEqual } from './tracking-security';

// ======================================================
// SECURITY CONFIGURATION
// ======================================================

const SESSION_DURATION = 8 * 60 * 60;

const LOGIN_WINDOW = 15 * 60;

const MAX_LOGIN_ATTEMPTS = 5;

const MAX_REQUEST_SIZE = 2048;

const PASSWORD_ITERATIONS = 100000;

const RATE_LIMIT_RETENTION = 24 * 60 * 60;

// ======================================================
// CRYPTOGRAPHIC UTILITIES
// ======================================================

const hex = (
  b: ArrayBuffer | Uint8Array
): string => {

  const bytes =
    b instanceof Uint8Array
      ? b
      : new Uint8Array(b);

  return Array.from(
    bytes,
    x => x.toString(16).padStart(2, '0')
  ).join('');
};

const digest = async (
  value: string
): Promise<string> => {

  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );

  return hex(hash);
};

const now = () =>
  Math.floor(Date.now() / 1000);

// ======================================================
// SECURE LOGIN REQUEST PARSING
// ======================================================

interface LoginInput {
  username: string;
  password: string;
}

async function readLoginInput(
  request: Request
): Promise<LoginInput | null> {

  if (
    request.headers.get('Origin') !==
      new URL(request.url).origin ||

    !request.headers
      .get('Content-Type')
      ?.startsWith('application/json')
  ) {
    return null;
  }

  const reader = request.body?.getReader();

  if (!reader) {
    return null;
  }

  const decoder = new TextDecoder();

  let size = 0;
  let text = '';

  try {

    while (true) {

      const part = await reader.read();

      if (part.done) {
        break;
      }

      size += part.value.byteLength;

      if (size > MAX_REQUEST_SIZE) {

        await reader.cancel();

        return null;
      }

      text += decoder.decode(
        part.value,
        { stream: true }
      );
    }

    const input: unknown = JSON.parse(
      text + decoder.decode()
    );

    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input)
    ) {
      return null;
    }

    const data = input as Record<
      string,
      unknown
    >;

    if (
      typeof data.username !== 'string' ||
      typeof data.password !== 'string'
    ) {
      return null;
    }

    const username =
      data.username.trim().toLowerCase();

    const password = data.password;

    if (
      !username ||
      username.length > 254 ||
      !password ||
      password.length > 256
    ) {
      return null;
    }

    return {
      username,
      password
    };

  } catch {

    return null;
  }
}

// ======================================================
// PER-CLIENT LOGIN RATE LIMITING
// ======================================================

async function loginClientHash(
  request: Request
): Promise<string> {

  // Cloudflare supplies CF-Connecting-IP.
  // Do not trust arbitrary X-Forwarded-For headers.

  const ip =
    request.headers.get('CF-Connecting-IP') ||
    'unknown-client';

  return digest(
    `admin-login:v1:${ip}`
  );
}

async function consumeLoginAttempt(
  env: BookingBindings,
  clientHash: string,
  timestamp: number
): Promise<boolean> {

  const attempts = await env.DB.prepare(`
    INSERT INTO admin_login_attempts (
      client_hash,
      window_started_at,
      attempts
    )

    VALUES (?, ?, 1)

    ON CONFLICT(client_hash)

    DO UPDATE SET

      attempts = CASE

        WHEN window_started_at <= ?

        THEN 1

        ELSE MIN(attempts + 1, 6)

      END,

      window_started_at = CASE

        WHEN window_started_at <= ?

        THEN excluded.window_started_at

        ELSE window_started_at

      END

    RETURNING attempts
  `)
    .bind(
      clientHash,
      timestamp,
      timestamp - LOGIN_WINDOW,
      timestamp - LOGIN_WINDOW
    )
    .first<number>('attempts');

  return (
    attempts !== null &&
    attempts <= MAX_LOGIN_ATTEMPTS
  );
}

// ======================================================
// RATE LIMIT RECORD CLEANUP
// ======================================================

async function cleanupLoginAttempts(
  env: BookingBindings,
  timestamp: number
): Promise<void> {

  await env.DB.prepare(`
    DELETE FROM admin_login_attempts

    WHERE window_started_at < ?
  `)
    .bind(
      timestamp - RATE_LIMIT_RETENTION
    )
    .run();
}

// ======================================================
// SESSION VALIDATION
// ======================================================

export async function session(
  env: BookingBindings,
  request: Request
) {

  const token = request.headers
    .get('Cookie')
    ?.match(
      /(?:^|;\s*)hr_session=([a-f0-9]{64})(?:;|$)/
    )?.[1];

  if (!token) {
    return null;
  }

  const tokenHash = await digest(token);

  return env.DB.prepare(`
    SELECT s.id

    FROM admin_sessions s

    JOIN owner_accounts o

      ON o.id = s.owner_id

    WHERE s.token_hash = ?

      AND s.revoked_at IS NULL

      AND s.expires_at > ?

      AND o.status = 'ACTIVE'

      AND o.id = 'himalayan-owner'
  `)
    .bind(
      tokenHash,
      now()
    )
    .first<{
      id: string;
    }>();
}

// ======================================================
// SECURE SESSION COOKIE
// ======================================================

export function cookie(
  request: Request,
  token: string,
  maxAge: number
): string {

  const url = new URL(request.url);

  const secure =
    url.protocol === 'https:';

  return [

    `hr_session=${token}`,

    'Path=/',

    'HttpOnly',

    'SameSite=Strict',

    `Max-Age=${maxAge}`,

    ...(secure ? ['Secure'] : [])

  ].join('; ');
}

// ======================================================
// PASSWORD HASH VERIFICATION
// ======================================================

async function verifyPassword(
  password: string,
  storedPassword: string
): Promise<boolean> {

  const parts = storedPassword.split(':');

  if (
    parts.length !== 3 ||

    parts[0] !== 'pbkdf2-sha256' ||

    !/^[a-f0-9]{32}$/.test(
      parts[1] ?? ''
    ) ||

    !/^[a-f0-9]{64}$/.test(
      parts[2] ?? ''
    )
  ) {
    return false;
  }

  const salt = Uint8Array.from(

    parts[1]!.match(/../g)!,

    x => parseInt(x, 16)

  );

  const key = await crypto.subtle.importKey(

    'raw',

    new TextEncoder().encode(password),

    'PBKDF2',

    false,

    ['deriveBits']
  );

  const derived = await crypto.subtle.deriveBits(

    {
      name: 'PBKDF2',

      hash: 'SHA-256',

      salt,

      iterations: PASSWORD_ITERATIONS
    },

    key,

    256
  );

  const actual = hex(derived);

  return secureEqual(
    actual,
    parts[2]!
  );
}

// ======================================================
// ADMIN LOGIN
// ======================================================

export async function login(
  env: BookingBindings,
  request: Request
): Promise<string | null> {

  // Reject malformed or oversized requests.

  const input = await readLoginInput(request);

  if (!input) {
    return null;
  }

  const timestamp = now();

  const clientHash = await loginClientHash(
    request
  );

  // Atomically enforce the per-client attempt limit.

  const allowed = await consumeLoginAttempt(

    env,

    clientHash,

    timestamp
  );

  if (!allowed) {
    return null;
  }

  // Retrieve the active owner account.

  const owner = await env.DB.prepare(`
    SELECT

      login_identifier,

      password_hash

    FROM owner_accounts

    WHERE id = 'himalayan-owner'

      AND status = 'ACTIVE'
  `)
    .first<{
      login_identifier: string;
      password_hash: string;
    }>();

  if (!owner?.password_hash) {
    return null;
  }

  // Verify password even when the username differs.

  const passwordValid = await verifyPassword(

    input.password,

    owner.password_hash
  );

  const usernameValid = secureEqual(

    input.username,

    owner.login_identifier
  );

  if (
    !passwordValid ||
    !usernameValid
  ) {
    return null;
  }

  // Generate a cryptographically random session token.

  const token = hex(
    crypto.getRandomValues(
      new Uint8Array(32)
    )
  );

  const tokenHash = await digest(token);

  // Store only the hashed session token.

  await env.DB.batch([

    env.DB.prepare(`
      INSERT INTO admin_sessions (
        id,
        owner_id,
        token_hash,
        created_at,
        expires_at
      )

      VALUES (?, ?, ?, ?, ?)
    `)
      .bind(

        crypto.randomUUID(),

        'himalayan-owner',

        tokenHash,

        timestamp,

        timestamp + SESSION_DURATION
      ),

    // Reset this client's limit after successful login.

    env.DB.prepare(`
      DELETE FROM admin_login_attempts

      WHERE client_hash = ?
    `)
      .bind(clientHash)

  ]);

  // Cleanup must not invalidate a successful login.

  try {

    await cleanupLoginAttempts(
      env,
      timestamp
    );

  } catch {

    // Authentication has already succeeded.
    // Cleanup can be retried on a later login.

  }

  return token;
}