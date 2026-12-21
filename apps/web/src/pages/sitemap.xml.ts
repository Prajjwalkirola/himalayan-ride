import type { APIRoute } from 'astro';
import { destinations } from '../config/business';

export const GET: APIRoute = ({ site }) => {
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
    ...destinations.map(({ slug }) => `/routes/${slug}`),
  ];
  const entries = site
    ? paths.map(
        (path) =>
          `<url><loc>${new URL(path, site).href.replaceAll('&', '&amp;')}</loc></url>`,
      )
    : [];
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join('')}</urlset>`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
  );
};
