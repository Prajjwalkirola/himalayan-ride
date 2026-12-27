interface Bindings {
  API?: { fetch: (request: Request) => Promise<Response> };
}

interface Context {
  request: Request;
  env: Bindings;
  next: () => Promise<Response>;
}

export const onRequest = async ({ request, env, next }: Context) => {
  const { pathname } = new URL(request.url);
  const isAdmin = /^\/admin(?:\/|$)/i.test(pathname);
  const isOwnerApi = /^\/api\/v1\/admin(?:\/|$)/i.test(pathname);
  const isApi = /^\/api(?:\/|$)/i.test(pathname);
  if (!isApi && !isAdmin) return next();

  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'X-Request-Id': crypto.randomUUID(),
  };
  if (
    (isAdmin && !/^\/admin\/?$/.test(pathname)) ||
    (isOwnerApi &&
      ![
        '/api/v1/admin/bookings',
        '/api/v1/admin/actions',
        '/api/v1/admin/overview',
        '/api/v1/admin/drivers',
        '/api/v1/admin/fleet',
        '/api/v1/admin/booking-additions',
        '/api/v1/admin/assignment-availability',
        '/api/v1/admin/promotions',
        '/api/v1/admin/login',
        '/api/v1/admin/logout',
        '/api/v1/admin/modules',
        '/api/v1/admin/portfolio',
        '/api/v1/admin/portfolio/upload',
        '/api/v1/admin/portfolio/replace',
      ].includes(pathname) &&
      !/^\/api\/v1\/admin\/portfolio\/image\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
        pathname,
      ))
  ) {
    return Response.json(
      {
        error: {
          code: 'ADMIN_UNAVAILABLE',
          message: 'Owner access is unavailable.',
        },
        requestId: headers['X-Request-Id'],
      },
      { status: 403, headers },
    );
  }

  if (isAdmin) return next();
  try {
    if (env.API) return await env.API.fetch(request);
  } catch {
    // Service binding failures return the same safe readiness error.
  }

  return Response.json(
    {
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'The service is currently unavailable.',
      },
      requestId: headers['X-Request-Id'],
    },
    { status: 503, headers },
  );
};
