import { expect, test } from '@playwright/test';

test('catalog only shows published packages and recovery checkbox is usable', async ({
  page,
}) => {
  await page.route('**/api/v1/catalog', (r) =>
    r.fulfill({ json: { packages: [] } }),
  );
  // No real challenge or email is performed in this UI-only smoke test.
  await page.route('https://challenges.cloudflare.com/**', (r) => r.abort());
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/packages');
    await expect(
      page.getByText('No tour packages are currently published.', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(page.getByText('Build your own tour')).toHaveCount(0);
    await page.goto('/find-booking');
    await expect(page.getByLabel('Booking reference')).toBeVisible();
    await page.getByRole('checkbox').check();
    await expect(page.getByRole('checkbox')).toBeChecked();
  }
});

test('existing booking tracking can submit an addition and see its status', async ({
  page,
}) => {
  const additions: unknown[] = [];
  await page.route('https://challenges.cloudflare.com/**', (r) => r.abort());
  await page.route('**/api/v1/bookings/track', async (r) => {
    const input = r.request().postDataJSON();
    if (input.action === 'request-addition') {
      expect(input.details).toBe('Please add photography');
      additions.push({
        id: input.requestId,
        details: input.details,
        status: 'PENDING',
        created_at: 2000000000,
        owner_response: null,
        reviewed_at: null,
      });
    }
    await r.fulfill({
      json: {
        status: 200,
        data: {
          booking: {
            public_reference: 'HR-FIXTURE',
            status: 'CONFIRMED',
            pickup: 'Bhimtal',
            destination: 'Nainital',
            requested_start: 2000000000,
            requested_end: 2000003600,
            passengers: 2,
          },
          quote: null,
          payments: [],
          additions,
          canRequestAddition: true,
        },
      },
    });
  });
  await page.goto('/booking/track#reference=HR-FIXTURE&token=fixture-only');
  await expect(
    page.getByRole('heading', { name: 'Add to your booking' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Request addition' }),
  ).toBeDisabled();
  await page
    .getByLabel('What would you like to add?')
    .fill('Please add photography');
  await page.getByRole('button', { name: 'Request addition' }).click();
  await expect(
    page.getByText('Awaiting owner review', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Please add photography', { exact: true }),
  ).toBeVisible();
});
