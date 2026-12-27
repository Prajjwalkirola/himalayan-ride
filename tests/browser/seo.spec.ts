import { expect, test } from '@playwright/test';

test('Pages serves crawl policy and sitemap XML and resolves every listed page', async ({
  request,
}) => {
  const sitemap = await request.get('/sitemap.xml', { maxRedirects: 0 });
  const robots = await request.get('/robots.txt', { maxRedirects: 0 });
  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()['content-type']).toContain('application/xml');
  expect(robots.status()).toBe(200);
  expect(robots.headers()['content-type']).toContain('text/plain');

  const xml = await sitemap.text();
  const policy = await robots.text();
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (match) => new URL(match[1]!),
  );
  if (/^Disallow: \/$/m.test(policy)) {
    // A local/preview build without an approved canonical origin is closed.
    expect(urls).toHaveLength(0);
    expect(await (await request.get('/')).text()).toContain('noindex');
    return;
  }
  expect(urls.length).toBeGreaterThanOrEqual(19);
  expect(new Set(urls.map((url) => url.href)).size).toBe(urls.length);
  expect(policy).toContain('Disallow: /admin');
  expect(policy).toContain('Disallow: /api');
  expect(policy).toContain(`Sitemap: ${urls[0]!.origin}/sitemap.xml`);

  for (const url of urls) {
    // Use the local Pages server; never send traffic to the production site.
    const result = await request.get(url.pathname, { maxRedirects: 0 });
    expect(result.status(), url.pathname).toBe(200);
    expect(result.headers()['content-type'], url.pathname).toContain(
      'text/html',
    );
    expect(result.headers()['x-robots-tag'] ?? '', url.pathname).not.toContain(
      'noindex',
    );
    const html = await result.text();
    expect(html, url.pathname).toContain(`href="${url.href}"`);
    expect(html, url.pathname).not.toContain('content="noindex,nofollow"');
  }
});
