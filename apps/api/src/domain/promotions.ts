import { promotionList, type Promotion } from '@himalayan/validation';

const destinations = [
  'Nainital',
  'Bhimtal',
  'Mukteshwar',
  'Ranikhet',
  'Kausani',
  'Jim Corbett',
  'Kainchi Dham',
  'Rishikesh',
];
async function choices(db: D1Database, current?: Promotion[]) {
  const targets: Record<string, string> = {
    '/packages': 'Tour packages',
    '/photography': 'Photography & videography',
    '/travel-films': 'Travel films',
    '/vehicle': 'Toyota Innova Crysta',
    '/booking': 'Book a ride',
    '/contact': 'Contact us',
    '/booking?service=sightseeing': 'Local sightseeing',
    '/booking?service=outstation': 'Outstation trips',
    '/booking?service=transfers': 'Airport & railway transfers',
    '/booking?service=family': 'Family & group travel',
  };
  const images: Record<string, string> = {
    '/images/ride-lakeside.webp': 'Innova by the lake',
    '/images/ride-vehicle.webp': 'Innova Crysta',
  };
  for (const name of destinations) {
    const slug = name.toLowerCase().replaceAll(' ', '-');
    targets['/routes/' + slug] = name;
    images['/images/' + slug + '.webp'] = name;
    images['/images/' + slug + '-wide.webp'] = name + ' (wide)';
  }
  for (const key of ['event', 'pre-wedding', 'videography', 'wedding'])
    images['/images/photography/' + key + '.webp'] = 'Photography · ' + key;
  // On public requests check only the portfolio images used by active banners.
  const photoIds = current?.map((s) => s.image.split('/').pop());
  const query =
    "SELECT p.id,p.title,p.alt_text FROM portfolio_photos p JOIN portfolio_albums a ON a.id=p.album_id WHERE p.status='READY' AND p.published=1 AND a.published=1";
  const [packs, photos] = await db.batch<Record<string, string>>([
    db.prepare(
      'SELECT id,title,description,price_paise,auto_quote,image_paths FROM tour_packages WHERE published=1 AND (visible_from IS NULL OR visible_from<=unixepoch()) AND (visible_until IS NULL OR visible_until>unixepoch()) ORDER BY category,title LIMIT 200',
    ),
    photoIds
      ? db
          .prepare(query + ' AND p.id IN (SELECT value FROM json_each(?))')
          .bind(JSON.stringify(photoIds))
      : db.prepare(query + ' ORDER BY p.sort_order,p.created_at DESC'),
  ]);
  for (const p of photos!.results)
    images['/api/v1/portfolio/image/' + p.id] =
      'Portfolio · ' + String(p.title || p.alt_text || p.id);
  const packages: Record<
    string,
    { title: string; description: string; price: string }
  > = {};
  const covers: Record<string, string> = {};
  for (const p of packs!.results) {
    const href =
      '/package-details?' + new URLSearchParams({ id: String(p.id) });
    packages[href] = {
      title: String(p.title),
      description: String(p.description || ''),
      price:
        p.price_paise == null
          ? ''
          : (Number(p.auto_quote) ? '' : 'From ') +
            new Intl.NumberFormat('en-IN', {
              style: 'currency',
              currency: 'INR',
              minimumFractionDigits: 0,
            }).format(Number(p.price_paise) / 100),
    };
    targets[href] = 'Package · ' + p.title;
    const cover = String(p.image_paths || '')
      .split('\n')
      .find((path) => Object.hasOwn(images, path));
    if (cover) covers[href] = cover;
  }
  return { targets, images, covers, packages };
}

async function read(db: D1Database) {
  const row = await db
    .prepare('SELECT revision, slides FROM homepage_promotions WHERE id=1')
    .first<{ revision: number; slides: string }>();
  if (!row) throw Error('Missing promotions');
  return promotionList.parse({
    revision: row.revision,
    slides: JSON.parse(row.slides),
  });
}
function available(s: Promotion, c: Awaited<ReturnType<typeof choices>>) {
  return Object.hasOwn(c.targets, s.href) && Object.hasOwn(c.images, s.image);
}
export async function published(db: D1Database) {
  const active = (await read(db)).slides.filter((s) => s.active);
  if (!active.length) return [];
  const c = await choices(db, active);
  return active
    .filter((s) => available(s, c))
    .map(({ title, description, image, href, cta }) => ({
      ...(c.packages[href]?.price ? { price: c.packages[href]?.price } : {}),
      title,
      description,
      image,
      href,
      cta,
    }));
}
export async function editor(db: D1Database) {
  return { ...(await read(db)), ...(await choices(db)) };
}
export async function savePromotions(db: D1Database, input: unknown) {
  const parsed = promotionList.safeParse(input);
  if (!parsed.success) return 'invalid';
  const { slides, revision } = parsed.data;
  const c = await editor(db);
  if (revision !== c.revision) return 'conflict';
  // Permit existing unavailable entries to remain hidden while editing other slides.
  const previous = c.slides.slice();
  for (const slide of slides) {
    if (available(slide, c)) continue;
    const old = previous.findIndex(
      (s) =>
        (s.active || !slide.active) &&
        JSON.stringify({ ...s, active: slide.active }) ===
          JSON.stringify(slide),
    );
    if (old < 0) return 'invalid';
    previous.splice(old, 1);
  }
  const result = await db
    .prepare(
      'UPDATE homepage_promotions SET revision=revision+1, slides=? WHERE id=1 AND revision=?',
    )
    .bind(JSON.stringify(slides), revision)
    .run();
  return result.meta.changes === 1 ? 'saved' : 'conflict';
}
