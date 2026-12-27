import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
const cars = ['Innova Crysta', 'Scorpio N', 'Bolero', 'Ertiga'].map(
  (display_name, i) => ({
    id: 'fixture-car-' + i,
    display_name,
    passenger_capacity: 6,
    description: 'Fixture verified features ' + i,
    air_conditioning: i === 0 ? 'AVAILABLE' : i === 1 ? 'NOT_AVAILABLE' : null,
    luggage_space: i === 0 ? '2 large suitcases' : null,
  }),
);
const views = [
  ['Exterior', 'Interior', 'Rear seats', 'Dashboard', 'Luggage space'],
  ['Exterior', 'Interior'],
  ['Exterior'],
  [],
];
const photos = cars.flatMap((v, i) =>
  (views[i] ?? []).map((title, j) => {
    const id =
      '00000000-0000-4000-8000-' + String(i * 10 + j).padStart(12, '0');
    return {
      id,
      vehicle_id: v.id,
      title,
      alt_text: v.display_name + ' ' + title,
      width: 1116,
      height: 566,
      imageUrl: '/api/v1/portfolio/image/' + id,
    };
  }),
);
const fixture = resolve('apps/web/public/images/ride-vehicle.webp');
for (const width of [320, 375, 768, 1024, 1440])
  test(
    'each car has independent non-clickable photos at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route('**/api/v1/vehicle-gallery', (r) =>
        r.fulfill({ json: { vehicles: cars, photos } }),
      );
      await page.route('**/api/v1/portfolio/image/**', (r) =>
        r.fulfill({ path: fixture, contentType: 'image/webp' }),
      );
      await page.goto('/vehicle');
      const first = page.getByRole('region', {
        name: 'Innova Crysta',
        exact: true,
      });
      const second = page.getByRole('region', {
        name: 'Scorpio N',
        exact: true,
      });
      const third = page.getByRole('region', { name: 'Bolero', exact: true });
      const fourth = page.getByRole('region', { name: 'Ertiga', exact: true });
      await expect(page.locator('.fleet-coverflow')).toHaveCount(4);
      await expect(
        first.getByRole('heading', { name: 'Innova Crysta' }),
      ).toBeVisible();
      await expect(
        first.getByText('Fixture verified features 0'),
      ).toBeVisible();
      await expect(
        first.getByRole('region', { name: 'Vehicle specifications' }),
      ).toContainText('2 large suitcases');
      await expect(
        first.locator('.fleet-vehicle-specifications dd').nth(1),
      ).toHaveText('Available');
      await expect(
        second.locator('.fleet-vehicle-specifications dd').nth(1),
      ).toHaveText('Not available');
      await expect(
        fourth.locator('.fleet-vehicle-specifications dd').nth(1),
      ).toHaveText('Confirm with owner');
      await expect(
        fourth.locator('.fleet-vehicle-specifications dd').nth(2),
      ).toHaveText('Confirm with owner');
      await expect(first.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Innova Crysta Exterior',
      );
      await first.locator('.fleet-slide-0 img').scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          first
            .locator('.fleet-slide-0 img')
            .evaluate((n: HTMLImageElement) => n.naturalWidth),
        )
        .toBeGreaterThan(0);
      await expect(second.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Scorpio N Exterior',
      );
      await first.getByRole('button', { name: 'Next photo' }).click();
      await expect(first.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Innova Crysta Interior',
      );
      await expect(second.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Scorpio N Exterior',
      );
      await first.getByRole('button', { name: 'Previous photo' }).click();
      await expect(first.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Innova Crysta Exterior',
      );
      await first
        .getByRole('button', { name: 'Show photo 5 — Luggage space' })
        .click();
      await expect(first.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Innova Crysta Luggage space',
      );
      await second.getByRole('button', { name: 'Next photo' }).click();
      await expect(second.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Scorpio N Interior',
      );
      await expect(first.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Innova Crysta Luggage space',
      );
      await expect(third.locator('.fleet-slide-0 img')).toHaveAttribute(
        'alt',
        'Bolero Exterior',
      );
      await expect(
        third.getByRole('button', { name: 'Next photo' }),
      ).toHaveCount(0);
      await expect(fourth.getByText('Photos coming soon')).toBeVisible();
      await expect(
        fourth.getByRole('button', { name: 'Next photo' }),
      ).toHaveCount(0);
      const url = page.url();
      await second.locator('.fleet-slide-0 img').scrollIntoViewIfNeeded();
      const box = await second.locator('.fleet-slide-0 img').boundingBox();
      if (box)
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      expect(page.url()).toBe(url);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await expect(
        first.getByRole('link', { name: 'Request a booking' }),
      ).toHaveAttribute('href', '/booking');
      if (width === 1440 && process.env.FLEET_SCREENSHOT)
        await page.screenshot({
          path: process.env.FLEET_SCREENSHOT,
          fullPage: true,
        });
    },
  );
test('booking side panel links to existing vehicle page', async ({ page }) => {
  await page.goto('/booking');
  await expect(
    page.getByRole('link', { name: 'Explore our vehicles & photos' }),
  ).toHaveAttribute('href', '/vehicle');
});
test('only actual returned reviews appear and the popup can be dismissed', async ({
  page,
}) => {
  await page.route('**/api/v1/reviews', (r) =>
    r.fulfill({
      json: {
        reviews: [
          { rating: 5, body: 'Fixture review solely for browser testing.' },
        ],
      },
    }),
  );
  await page.route('**/api/v1/vehicle-gallery', (r) =>
    r.fulfill({ json: { vehicles: [], photos: [] } }),
  );
  await page.goto('/');
  const popup = page.getByRole('complementary', {
    name: 'Recent verified review',
  });
  await expect(popup).toBeVisible({ timeout: 12000 });
  await expect(popup).toContainText(
    'Fixture review solely for browser testing.',
  );
  await page.getByRole('button', { name: 'Dismiss reviews' }).click();
  await expect(popup).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Customer reviews' }),
  ).toBeVisible();
});
test('empty gallery does not invent cars and no review popup without reviews', async ({
  page,
}) => {
  await page.route('**/api/v1/vehicle-gallery', (r) =>
    r.fulfill({ json: { vehicles: [], photos: [] } }),
  );
  await page.route('**/api/v1/reviews', (r) =>
    r.fulfill({ json: { reviews: [] } }),
  );
  await page.goto('/vehicle');
  await expect(
    page.getByText('Actual vehicle photos will appear as they are published.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next photo' })).toHaveCount(0);
  await page.goto('/');
  await expect(
    page.getByRole('region', { name: 'Customer reviews' }),
  ).toHaveCount(0);
});
