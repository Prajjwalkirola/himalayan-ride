import { describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../apps/web/functions/[[path]]';

function send(
  path: string,
  api?: { fetch: (request: Request) => Promise<Response> },
) {
  const request = new Request(`https://example.pages.dev${path}`);
  const next = vi.fn(async () => new Response('static asset'));
  const context = {
    request,
    env: api ? { API: api } : {},
    next,
  };

  return {
    response: onRequest(context),
    request,
    next,
  };
}

describe('same-origin Pages gateway', () => {
  // Block unsupported admin routes.
  it.each([
    '/admin/login',
    '/admin/bookings/new',
    '/api/v1/admin',
    '/api/v1/admin/settings',
  ])('denies owner route %s before forwarding', async (path) => {
    const binding = { fetch: vi.fn() };
    const { response, next } = send(path, binding);

    const result = await response;

    expect(result.status).toBe(403);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(binding.fetch).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  // Allow the owner login page without calling the backend.
  it('allows the owner login page without forwarding private API data', async () => {
    const binding = { fetch: vi.fn() };
    const { response, next } = send('/admin', binding);

    const result = await response;

    expect(result.status).toBe(200);
    expect(await result.text()).toBe('static asset');
    expect(next).toHaveBeenCalledOnce();
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  // Allow public static pages.
  it('passes static assets through', async () => {
    const { response, next } = send('/routes');

    expect(await (await response).text()).toBe('static asset');
    expect(next).toHaveBeenCalledOnce();
  });

  // Forward API requests to the backend Worker.
  it('forwards the original API request through the service binding', async () => {
    const binding = {
      fetch: vi.fn(async () => new Response('worker')),
    };

    const { response, request } = send('/api/v1/health', binding);

    expect(await (await response).text()).toBe('worker');
    expect(binding.fetch).toHaveBeenCalledWith(request);
  });

  // Fail safely when the backend binding is unavailable.
  it('fails safely when the Worker binding is missing', async () => {
    const result = await send('/api/v1/health').response;

    expect(result.status).toBe(503);
    expect(result.headers.get('X-Request-Id')).toBeTruthy();
  });

  // Prevent internal errors from being exposed to users.
  it('redacts upstream exceptions from the client response', async () => {
    const { response } = send('/api/v1/health', {
      fetch: vi
        .fn()
        .mockRejectedValue(new Error('internal service diagnostic')),
    });

    const result = await response;

    expect(result.status).toBe(503);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(await result.text()).not.toContain('internal service diagnostic');
  });
});
