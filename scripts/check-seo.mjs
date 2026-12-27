import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const dist = new URL('../apps/web/dist/', import.meta.url);
const origin = new URL(process.argv[2] || 'https://laadlitravels.pages.dev')
  .origin;
const read = (path) => readFileSync(new URL(path, dist), 'utf8');
const local = (path) => new URL(path, dist);
const decode = (value) =>
  value
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
const tags = (html, name) =>
  [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((match) =>
    Object.fromEntries(
      [...match[0].matchAll(/([\w:-]+)="([^"]*)"/g)].map((attr) => [
        attr[1],
        decode(attr[2]),
      ]),
    ),
  );
const schema = (html) =>
  [
    ...html.matchAll(
      /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ].map((match) => JSON.parse(match[1]));
const metadata = (html, key) =>
  tags(html, 'meta').find((tag) => tag.name === key || tag.property === key)
    ?.content;
const canonical = (html) =>
  tags(html, 'link').filter((tag) => tag.rel === 'canonical');
const routes = readdirSync(local('routes/'))
  .filter((file) => file.endsWith('.html'))
  .map((file) => '/routes/' + file.slice(0, -5));
const paths = [
  '/',
  '/vehicle',
  '/services',
  '/routes',
  '/packages',
  '/photography',
  '/travel-films',
  '/contact',
  '/privacy',
  '/terms',
  '/cancellation-policy',
  ...routes,
];
const sitemap = read('sitemap.xml');
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) =>
  decode(match[1]),
);
assert.match(
  sitemap,
  /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/,
);
assert.deepEqual(
  [...sitemapUrls].sort(),
  paths.map((path) => new URL(path, origin).href).sort(),
);
assert.equal(
  new Set(sitemapUrls).size,
  sitemapUrls.length,
  'duplicate sitemap URLs',
);
const robots = read('robots.txt');
assert.match(robots, /^User-agent: \*/m);
assert.match(robots, /^Disallow: \/admin$/m);
assert.match(robots, /^Disallow: \/api$/m);
assert.ok(
  !/^Disallow: \/$/m.test(robots),
  'production robots blocks all crawling',
);
assert.ok(robots.includes('Sitemap: ' + origin + '/sitemap.xml'));
const titles = new Set();
const descriptions = new Set();
for (const path of [...paths, '/image-credits', '/inquiry']) {
  const file = path === '/' ? 'index.html' : path.slice(1) + '.html';
  const html = read(file);
  const label = path + ': ';
  const title = decode(html.match(/<title>([^<]+)<\/title>/)?.[1] || '');
  const description = metadata(html, 'description');
  const expected = new URL(path, origin).href;
  assert.ok(title && !titles.has(title), label + 'missing or duplicate title');
  assert.ok(
    description && !descriptions.has(description),
    label + 'missing or duplicate description',
  );
  titles.add(title);
  descriptions.add(description);
  assert.deepEqual(
    canonical(html).map((tag) => tag.href),
    [expected],
    label + 'canonical',
  );
  assert.ok(
    !metadata(html, 'robots')?.includes('noindex'),
    label + 'unexpected noindex',
  );
  assert.equal(metadata(html, 'og:title'), title, label + 'Open Graph title');
  assert.equal(
    metadata(html, 'og:description'),
    description,
    label + 'Open Graph description',
  );
  assert.equal(metadata(html, 'og:url'), expected, label + 'Open Graph URL');
  assert.equal(metadata(html, 'twitter:title'), title, label + 'Twitter title');
  assert.equal(
    metadata(html, 'twitter:card'),
    'summary_large_image',
    label + 'Twitter card',
  );
  const image = new URL(metadata(html, 'og:image'));
  assert.equal(image.origin, origin);
  assert.equal(metadata(html, 'twitter:image'), image.href);
  assert.ok(
    existsSync(local(image.pathname.slice(1))),
    label + 'missing preview image',
  );
  const data = schema(html);
  if (path === '/') {
    assert.ok(data.some((item) => item['@type'] === 'TravelAgency'));
    assert.ok(data.some((item) => item['@type'] === 'WebSite'));
    assert.ok(metadata(html, 'google-site-verification'));
  } else {
    const breadcrumb = data.find((item) => item['@type'] === 'BreadcrumbList');
    assert.ok(breadcrumb, label + 'missing breadcrumb');
    assert.equal(breadcrumb.itemListElement.at(-1).item, expected);
    assert.deepEqual(
      breadcrumb.itemListElement.map((item) => item.position),
      breadcrumb.itemListElement.map((_, i) => i + 1),
    );
  }
  if (path.startsWith('/routes/'))
    assert.equal(
      image.pathname,
      '/images/' + path.split('/').at(-1) + '-wide.webp',
    );
}
for (const file of [
  '404',
  'admin',
  'booking',
  'booking/success',
  'booking/track',
  'find-booking',
  'custom-tour',
  'package-details',
]) {
  const html = read(file + '.html');
  assert.ok(
    metadata(html, 'robots')?.includes('noindex'),
    file + ': missing noindex',
  );
  assert.equal(canonical(html).length, 0, file + ': private canonical');
}
assert.ok(
  existsSync(local('google0012912f237d04d3.html')),
  'Google verification file missing',
);
console.log(
  `SEO passed: ${paths.length} sitemap entries, ${titles.size} unique public titles, ${routes.length} destination images, 8 noindex pages, verification and robots rules.`,
);
