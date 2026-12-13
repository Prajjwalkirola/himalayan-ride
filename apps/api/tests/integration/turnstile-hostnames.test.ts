import { describe, it, expect, vi, afterEach } from 'vitest';

import {
  allowedTurnstileHosts,
  verifyPublicTurnstile
} from '../../src/domain/turnstile';

import type {
  BookingBindings
} from '../../src/domain/public-booking';

const oldHost = 'himalayan-ride-5nu.pages.dev';
const newHost = 'laadlitravels.pages.dev';

const env = {
  TURNSTILE_SECRET_KEY: 'mock-production-secret',
  TURNSTILE_HOSTNAME: `${oldHost},${newHost}`
} as BookingBindings;

function request(host: string) {
  return new Request(`https://${host}/api/v1/contact`);
}

function mockVerification(
  hostname: string,
  action = 'contact',
  success = true
) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({ success, hostname, action }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json'
        }
      }
    )
  ));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Production Turnstile hostname migration', () => {

  it('parses and normalizes allowed hostnames', () => {
    expect(
      allowedTurnstileHosts(
        ` ${oldHost}, ${newHost.toUpperCase()} `
      )
    ).toEqual([oldHost, newHost]);
  });

  it('accepts the old production hostname', async () => {
    mockVerification(oldHost);

    await expect(
      verifyPublicTurnstile(
        env, request(oldHost), 'contact', 'token'
      )
    ).resolves.toBeUndefined();
  });

  it('accepts the new production hostname', async () => {
    mockVerification(newHost);

    await expect(
      verifyPublicTurnstile(
        env, request(newHost), 'contact', 'token'
      )
    ).resolves.toBeUndefined();
  });

  it('rejects an unknown hostname', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      verifyPublicTurnstile(
        env,
        request('unknown.example.com'),
        'contact',
        'token'
      )
    ).rejects.toMatchObject({ status: 503 });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects cross-domain tokens', async () => {
    mockVerification(oldHost);

    await expect(
      verifyPublicTurnstile(
        env, request(newHost), 'contact', 'token'
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects incorrect verification actions', async () => {
    mockVerification(newHost, 'review');

    await expect(
      verifyPublicTurnstile(
        env, request(newHost), 'contact', 'token'
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects unsuccessful verification', async () => {
    mockVerification(newHost, 'contact', false);

    await expect(
      verifyPublicTurnstile(
        env, request(newHost), 'contact', 'token'
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects the test secret in production', async () => {
    const testEnv = {
      ...env,
      TURNSTILE_SECRET_KEY:
        '1x0000000000000000000000000000000AA'
    };

    await expect(
      verifyPublicTurnstile(
        testEnv, request(newHost), 'contact', 'token'
      )
    ).rejects.toMatchObject({ status: 503 });
  });

  it('preserves local development verification', async () => {
    mockVerification('example.com');

    const localEnv = {
      ...env,
      TURNSTILE_HOSTNAME: 'localhost',
      TURNSTILE_SECRET_KEY:
        '1x0000000000000000000000000000000AA'
    };

    await expect(
      verifyPublicTurnstile(
        localEnv,
        new Request('http://127.0.0.1/api/v1/contact'),
        'contact',
        'token'
      )
    ).resolves.toBeUndefined();
  });
});