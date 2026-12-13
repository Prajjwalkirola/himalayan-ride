import {
  beforeEach,
  afterEach,
  expect,
  it
} from 'vitest';

import {
  migrate,
  newLocalDatabase
} from './local-d1';

import {
  login,
  session,
  cookie
} from '../../src/domain/admin-auth';

import type {
  BookingBindings
} from '../../src/domain/public-booking';

let platform: Awaited<
  ReturnType<typeof newLocalDatabase>
>;

let env: BookingBindings;

const ORIGIN = 'https://example.test';

const USERNAME = 'admin';

const PASSWORD = 'Synthetic-Admin-Password-2026';

const CLIENT_A = '192.0.2.10';

const CLIENT_B = '192.0.2.20';

const now = () =>
  Math.floor(Date.now() / 1000);

const hex = (bytes: ArrayBuffer) =>
  Array.from(
    new Uint8Array(bytes),
    b => b.toString(16).padStart(2, '0')
  ).join('');

// ======================================================
// REQUEST HELPERS
// ======================================================

function loginRequest(
  username = USERNAME,
  password = PASSWORD,
  ip = CLIENT_A
): Request {

  return new Request(
    `${ORIGIN}/api/v1/admin/login`,
    {
      method: 'POST',

      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': ip
      },

      body: JSON.stringify({
        username,
        password
      })
    }
  );
}

function sessionRequest(token: string): Request {

  return new Request(
    `${ORIGIN}/api/v1/admin/bookings`,
    {
      headers: {
        Cookie: `hr_session=${token}`
      }
    }
  );
}

async function sessionCount(): Promise<number> {

  return Number(
    await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM admin_sessions
    `).first<number>('total')
  );
}

// ======================================================
// ISOLATED DATABASE FIXTURE
// ======================================================

beforeEach(async () => {

  platform = await newLocalDatabase();

  env = {
    DB: platform.env.DB
  };

  await migrate(env.DB);

  const salt = new Uint8Array(16).fill(171);

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(PASSWORD),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: 100000
    },
    key,
    256
  );

  const passwordHash =
    `pbkdf2-sha256:${'ab'.repeat(16)}:${hex(derived)}`;

  await env.DB.prepare(`
  INSERT INTO owner_accounts (
    id,
    login_identifier,
    password_hash,
    status
  )

  VALUES (?, ?, ?, 'ACTIVE')

  ON CONFLICT(id)

  DO UPDATE SET
    login_identifier = excluded.login_identifier,
    password_hash = excluded.password_hash,
    status = 'ACTIVE'
`)
  .bind(
    'himalayan-owner',
    USERNAME,
    passwordHash
  )
  .run();

// Verify that the synthetic owner actually exists.

const fixtureOwner = await env.DB.prepare(`
  SELECT
    id,
    login_identifier,
    password_hash,
    status

  FROM owner_accounts

  WHERE id = 'himalayan-owner'
`).first<{
  id: string;
  login_identifier: string;
  password_hash: string;
  status: string;
}>();

expect(fixtureOwner).not.toBeNull();

expect(fixtureOwner?.login_identifier)
  .toBe(USERNAME);

expect(fixtureOwner?.password_hash)
  .toBe(passwordHash);

expect(fixtureOwner?.status)
  .toBe('ACTIVE');
}, 30000);

afterEach(async () => {

  await platform?.dispose();

});

// ======================================================
// TEST 1: VALID LOGIN
// ======================================================

it('authenticates valid owner credentials', async () => {

  const token = await login(
    env,
    loginRequest()
  );

  expect(token).toMatch(/^[a-f0-9]{64}$/);

  expect(await sessionCount()).toBe(1);

  expect(
    await session(env, sessionRequest(token!))
  ).not.toBeNull();

});

// ======================================================
// TEST 2: INVALID PASSWORD
// ======================================================

it('rejects incorrect passwords', async () => {

  expect(
    await login(
      env,
      loginRequest(USERNAME, 'wrong-password')
    )
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 3: INVALID USERNAME
// ======================================================

it('rejects incorrect usernames', async () => {

  expect(
    await login(
      env,
      loginRequest('unknown-user')
    )
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 4: BRUTE-FORCE PROTECTION
// ======================================================

it('blocks login after five failed attempts', async () => {

  for (let i = 0; i < 5; i++) {

    expect(
      await login(
        env,
        loginRequest(USERNAME, 'incorrect')
      )
    ).toBeNull();
  }

  // Even correct credentials must be blocked
  // until the rate-limit window expires.

  expect(
    await login(env, loginRequest())
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 5: INDEPENDENT CLIENT RATE LIMITS
// ======================================================

it('does not block an independent client', async () => {

  for (let i = 0; i < 5; i++) {

    await login(
      env,
      loginRequest(
        USERNAME,
        'incorrect',
        CLIENT_A
      )
    );
  }

  expect(
    await login(
      env,
      loginRequest(
        USERNAME,
        PASSWORD,
        CLIENT_A
      )
    )
  ).toBeNull();

  expect(
    await login(
      env,
      loginRequest(
        USERNAME,
        PASSWORD,
        CLIENT_B
      )
    )
  ).toMatch(/^[a-f0-9]{64}$/);

});

// ======================================================
// TEST 6: RATE-LIMIT EXPIRY
// ======================================================

it('allows login after the rate-limit window expires', async () => {

  for (let i = 0; i < 5; i++) {

    await login(
      env,
      loginRequest(USERNAME, 'incorrect')
    );
  }

  await env.DB.prepare(`
    UPDATE admin_login_attempts

    SET window_started_at = ?
  `)
    .bind(now() - 901)
    .run();

  expect(
    await login(env, loginRequest())
  ).toMatch(/^[a-f0-9]{64}$/);

});

// ======================================================
// TEST 7: SUCCESSFUL LOGIN RESETS LIMIT
// ======================================================

it('resets client attempts after successful login', async () => {

  for (let i = 0; i < 4; i++) {

    await login(
      env,
      loginRequest(USERNAME, 'incorrect')
    );
  }

  expect(
    await login(env, loginRequest())
  ).not.toBeNull();

  const attempts = await env.DB.prepare(`
    SELECT COUNT(*) AS total
    FROM admin_login_attempts
  `).first<number>('total');

  expect(attempts).toBe(0);

  expect(
    await login(env, loginRequest())
  ).not.toBeNull();

});

// ======================================================
// TEST 8: OVERSIZED REQUEST
// ======================================================

it('rejects oversized login request bodies', async () => {

  const request = new Request(
    `${ORIGIN}/api/v1/admin/login`,
    {
      method: 'POST',

      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': CLIENT_A
      },

      body: JSON.stringify({
        username: USERNAME,
        password: PASSWORD,
        padding: 'x'.repeat(4096)
      })
    }
  );

  expect(
    await login(env, request)
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 9: MALFORMED JSON
// ======================================================

it('rejects malformed JSON without throwing', async () => {

  const request = new Request(
    `${ORIGIN}/api/v1/admin/login`,
    {
      method: 'POST',

      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': CLIENT_A
      },

      body: '{"username":'
    }
  );

  expect(
    await login(env, request)
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 10: CROSS-ORIGIN LOGIN
// ======================================================

it('rejects cross-origin login requests', async () => {

  const request = new Request(
    `${ORIGIN}/api/v1/admin/login`,
    {
      method: 'POST',

      headers: {
        Origin: 'https://untrusted.example.test',
        'Content-Type': 'application/json'
      },

      body: JSON.stringify({
        username: USERNAME,
        password: PASSWORD
      })
    }
  );

  expect(
    await login(env, request)
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 11: HASHED SESSION STORAGE
// ======================================================

it('stores only the hashed session credential', async () => {

  const token = await login(
    env,
    loginRequest()
  );

  expect(token).not.toBeNull();

  const stored = await env.DB.prepare(`
    SELECT token_hash
    FROM admin_sessions
  `).first<string>('token_hash');

  const expected = hex(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(token!)
    )
  );

  expect(stored).toBe(expected);

  expect(stored).not.toBe(token);

});

// ======================================================
// TEST 12: INVALID SESSION TOKEN
// ======================================================

it('rejects unknown session tokens', async () => {

  await login(env, loginRequest());

  expect(
    await session(
      env,
      sessionRequest('f'.repeat(64))
    )
  ).toBeNull();

});

// ======================================================
// TEST 13: SESSION COOKIE SECURITY
// ======================================================

it('sets secure production session cookie attributes', () => {

  const value = cookie(
    loginRequest(),
    'a'.repeat(64),
    28800
  );

  expect(value).toContain('HttpOnly');

  expect(value).toContain('Secure');

  expect(value).toContain('SameSite=Strict');

  expect(value).toContain('Path=/');

  expect(value).toContain('Max-Age=28800');

});

// ======================================================
// TEST 14: CONCURRENT LOGIN RATE LIMIT
// ======================================================

it('atomically limits simultaneous failed login attempts', async () => {

  const results = await Promise.all(

    Array.from(
      { length: 10 },

      () => login(
        env,
        loginRequest(USERNAME, 'incorrect')
      )
    )
  );

  expect(
    results.every(result => result === null)
  ).toBe(true);

  const row = await env.DB.prepare(`
    SELECT attempts
    FROM admin_login_attempts
  `).first<{ attempts: number }>();

  expect(row?.attempts).toBe(6);

  expect(
    await login(env, loginRequest())
  ).toBeNull();

  expect(await sessionCount()).toBe(0);

});

// ======================================================
// TEST 15: EXPIRED RATE-LIMIT CLEANUP
// ======================================================

it('removes old rate-limit records after successful login', async () => {

  await env.DB.prepare(`
    INSERT INTO admin_login_attempts (
      client_hash,
      window_started_at,
      attempts
    )

    VALUES (?, ?, ?)
  `)
    .bind(
      'b'.repeat(64),
      now() - 90000,
      5
    )
    .run();

  expect(
    await login(env, loginRequest())
  ).not.toBeNull();

  const count = await env.DB.prepare(`
    SELECT COUNT(*) AS total
    FROM admin_login_attempts
  `).first<number>('total');

  expect(count).toBe(0);

});