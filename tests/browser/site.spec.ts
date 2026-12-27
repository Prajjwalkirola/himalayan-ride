import { expect, test } from '@playwright/test';
import { businessDate, tripDraftKey } from '../../packages/validation/src';

// ======================================================
// 1. RESPONSIVE HOMEPAGE AND IMAGE LOADING
// ======================================================

for (const width of [320, 375, 768, 1024, 1440]) {
  test(`homepage fits a ${width}px viewport and loads its photos`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });

    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      /Explore Uttarakhand/,
    );

    await expect
      .poll(() =>
        page
          .locator('.hero img')
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBeGreaterThan(0);

    await expect(page.locator('.destination-card')).toHaveCount(8);

    for (const image of await page.locator('.destination-card img').all()) {
      await image.scrollIntoViewIfNeeded();

      await expect
        .poll(() =>
          image.evaluate((element: HTMLImageElement) => element.naturalWidth),
        )
        .toBeGreaterThan(0);
    }

    // Verify that the page has no horizontal overflow.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);

    // Verify that quick booking form labels are not clipped.
    const clippedLabels = await page
      .locator('.quick-form label > span')
      .evaluateAll(
        (labels) =>
          labels.filter((label) => label.scrollWidth > label.clientWidth + 1)
            .length,
      );

    expect(clippedLabels).toBe(0);

    await page.evaluate(() => window.scrollTo(0, 0));

    await page.screenshot({
      path: testInfo.outputPath(`home-${width}.png`),
      fullPage: true,
    });
  });
}

// ======================================================
// 2. MOBILE NAVIGATION AND KEYBOARD ACCESSIBILITY
// ======================================================

test('opens and dismisses the mobile menu by keyboard', async ({ page }) => {
  await page.setViewportSize({
    width: 375,
    height: 812,
  });

  await page.goto('/');

  const menu = page.getByLabel('Main menu');

  await menu.focus();

  await page.keyboard.press('Enter');

  const navigation = page.getByRole('navigation', {
    name: 'Mobile navigation',
  });

  await expect(
    navigation.getByRole('link', {
      name: 'Our Vehicle',
    }),
  ).toBeVisible();

  await page.keyboard.press('Escape');

  await expect(navigation).toBeHidden();

  await expect(menu).toBeFocused();

  await menu.click();

  await navigation
    .getByRole('link', {
      name: 'Our Vehicle',
    })
    .click();

  // Navigation must work even when a fresh test database has no vehicles.
  // The fleet-gallery browser tests exercise actual vehicle headings and
  // photo carousels using explicit, isolated API fixtures.
  await expect(page).toHaveURL(/\/vehicle\/?$/);
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Our vehicles',
      exact: true,
    }),
  ).toBeVisible();
});

// ======================================================
// 3. CUSTOM TRIP DRAFT AND CUSTOMER PRIVACY
// ======================================================

test('carries a custom trip draft into booking without putting it in the URL', async ({
  page,
}) => {
  // Explicitly test the disabled-booking scenario.
  // This mock affects only this browser test.
  await page.route('**/api/v1/bookings/readiness', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        enabled: false,
      }),
    });
  });

  await page.goto('/');

  const quick = page.getByRole('region', {
    name: 'Book your ride',
  });

  await quick.getByLabel('Pickup location').fill('Custom hotel entrance');

  await quick.getByLabel('Destination').fill('A custom destination');

  const tomorrow = businessDate(new Date(Date.now() + 86_400_000));

  await quick.getByLabel('Travel date').fill(tomorrow);

  await quick.getByLabel('Passengers').fill('3');

  await quick
    .getByRole('button', {
      name: 'Review trip',
    })
    .click();

  // Verify that private trip details are not in the URL.
  await expect(page).toHaveURL(/\/booking\/?$/);

  // Verify that trip details were transferred correctly.
  await expect(page.getByLabel('Pickup location')).toHaveValue(
    'Custom hotel entrance',
  );

  await expect(page.getByLabel('Destination')).toHaveValue(
    'A custom destination',
  );

  await expect(page.getByLabel('Pickup date')).toHaveValue(tomorrow);

  await expect(page.getByLabel('Passengers')).toHaveValue('3');

  // Contact fields must remain disabled when booking
  // readiness is false.
  await expect(page.getByLabel('Full name')).toBeDisabled();

  await expect(
    page.getByRole('button', {
      name: 'Request a booking',
    }),
  ).toBeDisabled();

  // Updated message from BookingDraft.tsx.
  await expect(page.getByRole('status')).toHaveText(
    'Online booking is not enabled.',
  );

  // Temporary trip information must be removed
  // after it has been transferred.
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), tripDraftKey),
  ).toBeNull();
});

// ======================================================
// 4. DESTINATION PAGE AND BOOKING PREFILL
// ======================================================

test('opens a destination and prefills its booking link', async ({ page }) => {
  await page.goto('/routes');

  await page
    .getByRole('link', {
      name: 'Mukteshwar Hilltop getaway',
    })
    .click();

  await expect(
    page.getByRole('heading', {
      name: 'Taxi to Mukteshwar from Bhimtal & Nainital',
    }),
  ).toBeVisible();

  await expect(
    page.getByRole('link', {
      name: 'Original photograph',
    }),
  ).toBeVisible();

  await page
    .getByRole('link', {
      name: 'Plan a ride',
      exact: true,
    })
    .first()
    .click();

  await expect(page.getByLabel('Destination')).toHaveValue('Mukteshwar');
});

// ======================================================
// 5. PRIVACY HEADERS AND PROTECTED OWNER ROUTES
// ======================================================

test('booking pages preserve privacy headers and Pages denies owner routes', async ({
  page,
  request,
}) => {
  const booking = await page.goto('/booking/success');

  expect(booking?.headers()['cache-control']).toBe('no-store');

  expect(booking?.headers()['x-robots-tag']).toContain('noindex');

  await expect(
    page.getByText(/No booking request has been submitted/),
  ).toBeVisible();

  const admin = await request.get('/admin/bookings');

  // This is the protected Pages route, not the
  // authenticated Worker API endpoint.
  expect(admin.status()).toBe(403);

  expect(admin.headers()['cache-control']).toBe('no-store');

  expect(await admin.json()).toMatchObject({
    error: {
      code: 'ADMIN_UNAVAILABLE',
    },
  });

  const missing = await page.goto('/nonexistent-page');

  expect(missing?.status()).toBe(404);

  await expect(
    page.getByRole('heading', {
      name: 'Page not found',
    }),
  ).toBeVisible();
});

// ======================================================
// 6. EXTENSIONLESS WEBSITE URLS
// ======================================================

test('Pages serves extensionless links without adding a trailing slash', async ({
  request,
}) => {
  for (const path of ['/contact', '/routes/nainital', '/booking']) {
    const result = await request.get(path, {
      maxRedirects: 0,
    });

    expect(result.status(), path).toBe(200);

    expect(result.headers()['content-type']).toContain('text/html');

    expect(result.headers()['x-frame-options']).toBe('DENY');
  }
});

// ======================================================
// 7. WEBSITE BRANDING AND NAVIGATION
// ======================================================

test('the visible brand wording is also the home link name', async ({
  page,
}) => {
  await page.goto('/');

  await expect(
    page.getByRole('link', {
      name: 'Laadli Travels Car Rental & Travel Services',
    }),
  ).toHaveCount(2);

  await expect(
    page
      .getByRole('navigation', {
        name: 'Main navigation',
        exact: true,
      })
      .getByRole('link', {
        name: 'Home',
        exact: true,
      }),
  ).toHaveAttribute('aria-current', 'page');
});

// ======================================================
// 8. WEBSITE FALLBACK WITHOUT JAVASCRIPT
// ======================================================

test.describe('trip planner without JavaScript', () => {
  test.use({
    javaScriptEnabled: false,
  });

  test('offers a direct route before customers enter a draft', async ({
    page,
  }) => {
    await page.goto('/');

    const quick = page.getByRole('region', {
      name: 'Book your ride',
    });

    await expect(quick.getByLabel('Pickup location')).toBeHidden();

    await quick
      .getByRole('link', {
        name: 'Open trip planner',
      })
      .click();

    await expect(page).toHaveURL(/\/booking$/);

    await expect(
      page.getByRole('heading', {
        name: 'Plan your ride',
      }),
    ).toBeVisible();
  });
});

// ======================================================
// 9. REAL CLOUDFLARE WORKER AND D1 CONNECTIVITY
// ======================================================

test('the browser reaches the real Worker and local D1 over the same origin', async ({
  page,
}) => {
  await page.goto('/');

  const health = await page.evaluate(async () => {
    const response = await fetch('/api/v1/health');

    return {
      status: response.status,
      cache: response.headers.get('Cache-Control'),
      id: response.headers.get('X-Request-Id'),
      body: await response.json(),
    };
  });

  expect(health.status).toBe(200);

  expect(health.cache).toBe('no-store');

  expect(health.body).toMatchObject({
    data: {
      status: 'ok',
    },
    requestId: health.id,
  });
});

// ======================================================
// 10. ADMIN AUTHENTICATION AND FAIL-CLOSED API TEST
// ======================================================
// ======================================================
// 10. ADMIN SECURITY AND PUBLIC API VALIDATION
// ======================================================

test('the Worker rejects owner access and fails closed for invalid requests', async ({
  request,
}) => {
  // 1. Unauthenticated admin access
  const admin = await request.get('/api/v1/admin/bookings');

  expect(admin.status()).toBe(401);
  expect(admin.headers()['cache-control']).toBe('no-store');

  // 2. Expected endpoint responses in the isolated test environment
  const endpoints = [
    {
      path: 'bookings',
      status: 503,
      body: {
        error: 'Booking requests are not enabled.',
      },
    },
    {
      path: 'bookings/track',
      status: 400,
      body: {
        status: 400,
        error: 'Invalid request',
      },
    },
    {
      path: 'inquiries',
      status: 503,
      body: {
        error: {
          code: 'FEATURE_UNAVAILABLE',
          message: 'This service is currently unavailable.',
        },
      },
    },
    {
      path: 'availability/check',
      status: 200,
      body: {
        status: 'INVALID_TIME_RANGE',
      },
    },
  ];

  // 3. Verify each endpoint independently
  for (const endpoint of endpoints) {
    const result = await request.post(`/api/v1/${endpoint.path}`, {
      data: {
        probe: 'do not echo',
      },
    });

    const body = await result.text();

    // Tracking may be intentionally unconfigured in a clean local checkout.
    // Both paths must fail closed; the configured path is also covered by integration tests.
    const trackingUnavailable =
      endpoint.path === 'bookings/track' && result.status() === 503;
    const expectedStatus = trackingUnavailable ? 503 : endpoint.status;
    const expectedBody = trackingUnavailable
      ? { status: 503, error: 'Tracking unavailable' }
      : endpoint.body;

    // Verify HTTP status
    expect
      .soft(result.status(), `${endpoint.path}: HTTP status`)
      .toBe(expectedStatus);

    // Verify privacy headers
    expect
      .soft(
        result.headers()['cache-control'],
        `${endpoint.path}: cache protection`,
      )
      .toBe('no-store');

    // Verify sensitive input is not reflected
    expect
      .soft(body, `${endpoint.path}: input privacy`)
      .not.toContain('do not echo');

    // Verify response content type
    expect
      .soft(result.headers()['content-type'], `${endpoint.path}: content type`)
      .toContain('application/json');

    // Verify the actual business response
    expect
      .soft(JSON.parse(body), `${endpoint.path}: response body`)
      .toMatchObject(expectedBody);
  }
});
