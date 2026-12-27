import { published, editor, savePromotions } from './domain/promotions';
import portfolioRoutes from './domain/portfolio-routes';
import type { PortfolioBindings } from './domain/portfolio';
import { VerificationError } from './domain/turnstile';
import {
  adminModule,
  moduleInput,
  publicModule,
} from './domain/business-modules';
import { login, session, cookie } from './domain/admin-auth';
import {
  checkAvailability,
  checkFleetAvailability,
} from './domain/availability';
import { getFleetCalendar } from './domain/fleet-calendar';
import { driverCalendar } from './domain/driver-details';
import { getAssignmentAvailability } from './domain/assignment-availability';
import { customerRequest } from './domain/customer';
import {
  ownerBookingAdditions,
  reviewBookingAddition,
} from './domain/booking-additions';
import { ownerAction } from './domain/owner-actions';
import {
  bookingReady,
  submitBooking,
  type BookingBindings,
} from './domain/public-booking';
import { DomainError } from './domain/errors';
import {
  deliverNotifications,
  deliverQuotationResponses,
  deliverCustomerNotifications,
  deliverPhotographyNotifications,
  deliverBookingAdditionNotifications,
  type MailBindings,
} from './domain/notifications';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { HTTPException } from 'hono/http-exception';

type Env = {
  Bindings: BookingBindings & PortfolioBindings;
  Variables: { requestId: string };
};
const app = new Hono<Env>();

app.use('*', async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  await next();
});

app.use(
  '*',
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
    referrerPolicy: 'no-referrer',
    xFrameOptions: 'DENY',
  }),
);

app.get('/api/v1/health', async (c) => {
  const turnaround = await c.env.DB.prepare(
    'SELECT business_settings.default_turnaround_minutes FROM business_settings WHERE id = 1',
  ).first<number>('default_turnaround_minutes');
  if (turnaround === null)
    throw new Error('Business settings are unavailable.');
  return c.json({ data: { status: 'ok' }, requestId: c.get('requestId') });
});

app.post('/api/v1/admin/login', async (c) => {
  if (
    c.req.header('Origin') !== new URL(c.req.url).origin ||
    !c.req.header('Content-Type')?.startsWith('application/json')
  )
    return c.json({ error: 'Invalid request' }, 400);
  const token = await login(c.env, c.req.raw);
  if (!token)
    return c.json({ error: 'Invalid credentials or too many attempts' }, 401);
  c.header('Set-Cookie', cookie(c.req.raw, token, 28800));
  return c.json({ ok: true });
});
app.use('/api/v1/admin/*', async (c, next) => {
  if (!(await session(c.env, c.req.raw)))
    return c.json({ error: 'Unauthorized' }, 401);
  if (
    c.req.method !== 'GET' &&
    c.req.header('Origin') !== new URL(c.req.url).origin
  )
    return c.json({ error: 'Invalid origin' }, 403);
  await next();
});
app.post('/api/v1/admin/logout', async (c) => {
  const active = await session(c.env, c.req.raw);
  if (active)
    await c.env.DB.prepare(
      'UPDATE admin_sessions SET revoked_at=unixepoch() WHERE id=?',
    )
      .bind(active.id)
      .run();
  c.header('Set-Cookie', cookie(c.req.raw, '', 0));
  return c.json({ ok: true });
});
app.get('/api/v1/admin/bookings', async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT id,public_reference,status,customer_name,customer_phone,customer_email,pickup,destination,requested_start,requested_end,(SELECT scheduled_end FROM vehicle_schedule WHERE booking_id=bookings.id) AS scheduled_end,(SELECT actual_completion FROM vehicle_schedule WHERE booking_id=bookings.id) AS actual_completion,(SELECT occupied_end FROM vehicle_schedule WHERE booking_id=bookings.id AND reservation_status='ACTIVE') AS available_after,(SELECT display_name FROM vehicles WHERE id=bookings.vehicle_id) AS vehicle_name,vehicle_id,coalesce((SELECT registration_number FROM booking_driver_details WHERE booking_id=bookings.id),(SELECT registration_number FROM vehicles WHERE id=bookings.vehicle_id)) AS registration_number,(SELECT driver_id FROM booking_driver_details WHERE booking_id=bookings.id) AS driver_id,(SELECT driver_name FROM booking_driver_details WHERE booking_id=bookings.id) AS driver_name,(SELECT driver_phone FROM booking_driver_details WHERE booking_id=bookings.id) AS driver_phone,(SELECT updated_at FROM booking_driver_details WHERE booking_id=bookings.id) AS driver_updated_at,passengers,special_requirements,(SELECT title FROM package_booking_details WHERE booking_id=bookings.id) AS package_title,(SELECT listed_price_paise/100.0 FROM package_booking_details WHERE booking_id=bookings.id) AS package_price_inr,(SELECT customized FROM package_booking_details WHERE booking_id=bookings.id) AS package_customized,(SELECT itinerary FROM package_booking_details WHERE booking_id=bookings.id) AS package_itinerary,(SELECT total_paise/100.0 FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS latest_quote_inr,(SELECT advance_paise/100.0 FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS advance_inr,(SELECT status FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS quote_status,(SELECT id FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS quote_id,(SELECT expires_at FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS quote_expires_at,(SELECT accepted_at FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS quote_accepted_at,(SELECT acceptance_kind FROM quotations WHERE booking_id=bookings.id ORDER BY revision DESC LIMIT 1) AS quote_acceptance_kind FROM bookings ORDER BY created_at DESC LIMIT 100",
  ).all();
  return c.json({ bookings: rows.results });
});

app.get('/api/v1/admin/booking-additions', async (c) =>
  c.json({ additions: await ownerBookingAdditions(c.env.DB) }),
);
app.post('/api/v1/admin/booking-additions', async (c) => {
  try {
    const saved = await reviewBookingAddition(
      c.env.DB,
      await moduleInput(c.req.raw),
    );
    return saved
      ? c.json({ ok: true })
      : c.json(
          {
            error:
              'The request was already reviewed or the response is invalid.',
          },
          409,
        );
  } catch {
    return c.json({ error: 'Invalid request' }, 400);
  }
});

app.get('/api/v1/promotions', async (c) =>
  c.json({ slides: await published(c.env.DB) }),
);
app.get('/api/v1/admin/promotions', async (c) =>
  c.json(await editor(c.env.DB)),
);
app.post('/api/v1/admin/promotions', async (c) => {
  const input = await moduleInput(c.req.raw).catch(() => null);
  const result = await savePromotions(c.env.DB, input);
  if (result === 'conflict')
    return c.json({ error: 'Refresh before editing.' }, 409);
  if (result === 'invalid')
    return c.json({ error: 'Check your image, link and text.' }, 400);
  return c.json({ ok: true });
});

app.get('/api/v1/admin/fleet', async (c) =>
  c.json(await getFleetCalendar(c.env.DB)),
);

app.get('/api/v1/admin/assignment-availability', async (c) => {
  const minutes = c.req.query('repositionMinutes');
  if (minutes === undefined || !/^\d{1,5}$/.test(minutes))
    return c.json({ error: 'Enter valid repositioning minutes.' }, 400);
  try {
    return c.json(
      await getAssignmentAvailability(
        c.env.DB,
        c.req.query('bookingId'),
        Number(minutes),
        c.req.query('vehicleId'),
      ),
    );
  } catch (error) {
    if (error instanceof DomainError && error.code !== 'DATABASE_UNAVAILABLE') {
      return c.json({ error: error.message }, 409);
    }
    throw error;
  }
});

app.get('/api/v1/admin/overview', async (c) => {
  const db = c.env.DB;
  const [reservations, vehicles, payments, notifications] = await db.batch([
    db.prepare(
      "SELECT r.id,r.category,r.occupied_start,r.service_end,r.occupied_end,r.status,b.public_reference FROM vehicle_reservations r LEFT JOIN bookings b ON b.id=r.booking_id WHERE r.status='ACTIVE' ORDER BY r.occupied_start LIMIT 200",
    ),
    db.prepare(
      'SELECT id,display_name,passenger_capacity,capacity_status,status,turnaround_minutes,registration_number,preferred_driver_id FROM vehicles',
    ),
    db.prepare(
      'SELECT p.id,p.booking_id,p.kind,p.amount_paise,p.method,p.recorded_at,b.public_reference FROM offline_payment_records p JOIN bookings b ON b.id=p.booking_id ORDER BY p.recorded_at DESC LIMIT 200',
    ),
    db.prepare(
      "SELECT n.event_type,n.status,n.attempt_count,n.created_at,n.error_category,b.public_reference FROM notification_outbox n JOIN bookings b ON b.id=n.booking_id UNION ALL SELECT 'Customer: '||n.event,n.status,n.attempts,n.due,NULL,b.public_reference FROM customer_outbox n JOIN bookings b ON b.id=n.booking_id UNION ALL SELECT 'Photography: '||recipient_kind||' '||event,status,attempts,due,NULL,request_id FROM photography_outbox UNION ALL SELECT 'Owner: quotation '||n.event,n.status,n.attempts,n.created_at,n.error_category,b.public_reference FROM owner_quotation_outbox n JOIN bookings b ON b.id=n.booking_id ORDER BY 4 DESC LIMIT 100",
    ),
  ]);
  return c.json({
    reservations: reservations?.results ?? [],
    vehicles: vehicles?.results ?? [],
    payments: payments?.results ?? [],
    notifications: notifications?.results ?? [],
  });
});

app.post('/api/v1/admin/actions', async (c) => {
  if (
    c.req.header('Origin') !== new URL(c.req.url).origin ||
    !c.req.header('Content-Type')?.startsWith('application/json')
  )
    return c.json({ error: 'Invalid request' }, 400);
  const text = await c.req.text();
  if (text.length > 4096) return c.json({ error: 'Invalid request' }, 400);
  try {
    const input = JSON.parse(text);
    if (!input || typeof input !== 'object')
      return c.json({ error: 'Invalid request' }, 400);
    await ownerAction(c.env.DB, input);
    c.executionCtx.waitUntil(
      Promise.all([
        deliverNotifications(c.env),
        deliverCustomerNotifications(c.env),
      ]),
    );
    return c.json({ ok: true });
  } catch (e) {
    if (e instanceof DomainError) return c.json({ error: e.message }, 409);
    return c.json({ error: 'Action failed' }, 400);
  }
});

app.get('/api/v1/admin/drivers', async (c) =>
  c.json(await driverCalendar(c.env.DB)),
);
app.get('/api/v1/admin/modules', async (c) => {
  const db = c.env.DB;
  const [vehicles, packages, photos, reviews, inquiries, drivers] =
    await db.batch([
      db.prepare('SELECT * FROM vehicles'),
      db.prepare('SELECT * FROM tour_packages'),
      db.prepare('SELECT * FROM photo_requests ORDER BY start'),
      db.prepare(
        'SELECT r.*,b.public_reference FROM customer_reviews r JOIN bookings b ON b.id=r.booking_id ORDER BY r.submitted_at DESC,r.booking_id LIMIT 250',
      ),
      db.prepare(
        'SELECT * FROM contact_inquiries ORDER BY created DESC LIMIT 200',
      ),
      db.prepare('SELECT * FROM drivers ORDER BY name,id'),
    ]);
  return c.json({
    vehicles: vehicles?.results,
    packages: packages?.results,
    photos: photos?.results,
    reviews: reviews?.results,
    inquiries: inquiries?.results,
    drivers: drivers?.results,
  });
});
app.post('/api/v1/admin/modules', async (c) => {
  try {
    await adminModule(c.env.DB, await moduleInput(c.req.raw));
    c.executionCtx.waitUntil(deliverPhotographyNotifications(c.env));
    return c.json({ ok: true });
  } catch {
    return c.json(
      { error: 'Unable to save. Check fields or conflicting reservations.' },
      409,
    );
  }
});
app.get('/api/v1/reviews', async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT r.rating,r.body FROM customer_reviews r JOIN bookings b ON b.id=r.booking_id WHERE r.published=1 AND b.status='COMPLETED' ORDER BY r.submitted_at DESC,r.booking_id LIMIT 100",
  ).all();
  return c.json({ reviews: rows.results });
});
app.get('/api/v1/catalog', async (c) => {
  const [packages, reviews, vehicles] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT id,title,description,duration,price_paise,auto_quote,pickup,hours,category,image_paths,itinerary,inclusions,exclusions,before_you_go,season_label FROM tour_packages WHERE published=1 AND (visible_from IS NULL OR visible_from <= unixepoch()) AND (visible_until IS NULL OR visible_until > unixepoch()) ORDER BY category,title LIMIT 200',
    ),
    c.env.DB.prepare(
      "SELECT r.rating,r.body FROM customer_reviews r JOIN bookings b ON b.id=r.booking_id WHERE r.published=1 AND b.status='COMPLETED' ORDER BY r.submitted_at DESC,r.booking_id LIMIT 100",
    ),
    c.env.DB.prepare(
      "SELECT id,display_name,passenger_capacity FROM vehicles WHERE status='ACTIVE' AND capacity_status='VERIFIED'",
    ),
  ]);
  return c.json({
    packages: packages?.results,
    reviews: reviews?.results,
    vehicles: vehicles?.results,
  });
});
app.post('/api/v1/public/modules', async (c) => {
  try {
    await publicModule(c.env, c.req.raw);
    c.executionCtx.waitUntil(
      Promise.all([
        deliverCustomerNotifications(c.env),
        deliverPhotographyNotifications(c.env),
      ]),
    );
    return c.json({ ok: true });
  } catch (error) {
    if (error instanceof VerificationError)
      return c.json({ error: error.message }, error.status);
    return c.json(
      { error: 'Request could not be saved. Check details or try later.' },
      400,
    );
  }
});
app.route('/', portfolioRoutes);

for (const path of ['/admin', '/admin/*', '/api/v1/admin', '/api/v1/admin/*']) {
  app.all(path, (c) =>
    c.json(
      {
        error: {
          code: 'ADMIN_UNAVAILABLE',
          message: 'Owner access is unavailable.',
        },
        requestId: c.get('requestId'),
      },
      403,
    ),
  );
}

app.get('/api/v1/bookings/readiness', async (c) =>
  c.json({ enabled: await bookingReady(c.env) }),
);
app.post('/api/v1/bookings', async (c) => {
  try {
    const result = await submitBooking(c.env, c.req.raw);
    if ('error' in result)
      return c.json({ error: result.error }, result.status);
    c.executionCtx.waitUntil(
      Promise.all([
        deliverNotifications(c.env),
        deliverCustomerNotifications(c.env),
      ]),
    );
    return c.json(
      { reference: result.reference, trackingToken: result.trackingToken },
      201,
    );
  } catch (error) {
    if (error instanceof DomainError && error.code !== 'DATABASE_UNAVAILABLE')
      return c.json(
        {
          error:
            'Booking could not be saved. Check your details or contact the owner.',
        },
        400,
      );
    throw error;
  }
});

app.post('/api/v1/availability/check', async (c) => {
  const x = await c.req.json();
  const trip = {
    start: x.start,
    serviceEnd: x.end,
    passengers: x.passengers,
    repositionMinutes: 0,
  };
  const result =
    typeof x.vehicleId === 'string'
      ? await checkAvailability(c.env.DB, { ...trip, vehicleId: x.vehicleId })
      : await checkFleetAvailability(c.env.DB, trip);
  return c.json({ status: result.status });
});
for (const path of ['/inquiries']) {
  app.post(`/api/v1${path}`, (c) =>
    c.json(
      {
        error: {
          code: 'FEATURE_UNAVAILABLE',
          message: 'This service is currently unavailable.',
        },
        requestId: c.get('requestId'),
      },
      503,
    ),
  );
}

app.post('/api/v1/bookings/track', async (c) => {
  const result = await customerRequest(c.env, c.req.raw);
  if ('additionQueued' in result && result.additionQueued) {
    c.executionCtx.waitUntil(deliverBookingAdditionNotifications(c.env));
  }
  if ('quotationResponseQueued' in result && result.quotationResponseQueued) {
    c.executionCtx.waitUntil(
      Promise.all([
        deliverQuotationResponses(c.env),
        deliverCustomerNotifications(c.env),
      ]),
    );
  }
  return c.json(result, result.status);
});

app.notFound((c) =>
  c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: 'The requested endpoint was not found.',
      },
      requestId: c.get('requestId'),
    },
    404,
  ),
);

app.onError((error, c) => {
  // Avoid writing raw exceptions or request data to platform logs.
  const status =
    error instanceof HTTPException && error.status === 400 ? 400 : 503;
  return c.json(
    {
      error:
        status === 400
          ? { code: 'INVALID_REQUEST', message: 'The request is invalid.' }
          : {
              code: 'SERVICE_UNAVAILABLE',
              message: 'The service is currently unavailable.',
            },
      requestId: c.get('requestId'),
    },
    status,
  );
});

export default Object.assign(app, {
  scheduled(
    _event: ScheduledController,
    env: MailBindings,
    ctx: ExecutionContext,
  ) {
    ctx.waitUntil(
      Promise.all([
        deliverNotifications(env),
        deliverCustomerNotifications(env),
        deliverPhotographyNotifications(env),
        deliverBookingAdditionNotifications(env),
        deliverQuotationResponses(env),
      ]),
    );
  },
});
