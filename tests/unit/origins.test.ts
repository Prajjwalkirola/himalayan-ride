import { describe, expect, it } from 'vitest';
import { canonicalOrigin, localApiOrigin } from '../../apps/web/config/origins';

describe('build and local proxy origins', () => {
  it('uses the configured HTTPS origin or omits the production canonical origin', () => {
    expect(canonicalOrigin()).toBeUndefined();
    expect(canonicalOrigin('https://himalayan-ride.pages.dev/')).toBe(
      'https://himalayan-ride.pages.dev',
    );
  });

  it.each([
    'http://himalayan-ride.pages.dev',
    'https://himalayan-ride.pages.dev/preview',
    'https://example.test/#section',
  ])('rejects invalid canonical origins', (value) => {
    expect(() => canonicalOrigin(value)).toThrow(/PUBLIC_SITE_URL/);
  });

  it('defaults to the local Worker and permits loopback alternatives', () => {
    expect(localApiOrigin()).toBe('http://127.0.0.1:8787');
    expect(localApiOrigin('https://[::1]:8787/')).toBe('https://[::1]:8787');
    expect(localApiOrigin('http://localhost:8790')).toBe(
      'http://localhost:8790',
    );
  });

  it.each([
    'https://api.example.test',
    'http://127.0.0.1:8787/api/v1',
    'http://127.0.0.1:8787/?preview=true',
  ])('rejects nonlocal and path-based proxy settings', (value) => {
    expect(() => localApiOrigin(value)).toThrow(/API_LOCAL_ORIGIN/);
  });

  it('keeps credentials out of configuration errors', () => {
    expect(() =>
      localApiOrigin('http://user:example-password@localhost:8787'),
    ).toThrow('API_LOCAL_ORIGIN must be a bare URL origin.');
  });
});
