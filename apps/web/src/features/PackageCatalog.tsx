import { useEffect, useState } from 'react';
import { destinations } from '../config/business';

type TravelPackage = {
  id: string;
  title: string;
  description: string;
  category: string;
  duration: string;
  price_paise: number | null;
  auto_quote: number;
  pickup: string;
  image_paths: string;
  itinerary: string;
  inclusions: string;
  exclusions: string;
  before_you_go: string;
  season_label: string;
};

const categories = [
  ['POPULAR', 'Popular Uttarakhand tour packages'],
  ['SPECIAL', 'Special tour packages'],
  ['SEASONAL', 'Seasonal and event packages'],
] as const;
const imagePaths = (p: TravelPackage) =>
  (p.image_paths || '')
    .split(/\r?\n/)
    .filter(
      (s) =>
        /^\/images\/[a-zA-Z0-9/_-]+\.(webp|png|jpe?g)$/.test(s) ||
        /^\/api\/v1\/portfolio\/image\/[a-zA-Z0-9_-]+$/.test(s),
    );
const price = (p: TravelPackage) =>
  p.price_paise == null
    ? 'Request quotation'
    : (p.auto_quote ? '' : 'From ') +
      new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
      }).format(p.price_paise / 100);
const detailUrl = (p: TravelPackage) =>
  '/package-details?' + new URLSearchParams({ id: p.id });
const bookingUrl = (p: TravelPackage) =>
  '/booking?' + new URLSearchParams({ packageId: p.id });
const lines = (s: string) =>
  s
    .split(/[\n;]+/)
    .map((l) => l.trim())
    .filter(Boolean);

function PackageCard({ pack }: { pack: TravelPackage }) {
  const cover = imagePaths(pack)[0];
  return (
    <article className="tour-card">
      <a className="tour-image-link" href={detailUrl(pack)}>
        {cover ? (
          <img src={cover} alt={pack.title} loading="lazy" />
        ) : (
          <div className="tour-no-image">Tour package</div>
        )}
      </a>
      <div className="tour-card-body">
        <small>{pack.season_label || pack.duration}</small>
        <h3>
          <a href={detailUrl(pack)}>{pack.title}</a>
        </h3>
        <p>{pack.description}</p>
        <strong>{price(pack)}</strong>
        <a href={detailUrl(pack)} className="button button-outline">
          View package
        </a>
      </div>
    </article>
  );
}

function PackageDetail({
  pack,
  other,
}: {
  pack: TravelPackage;
  other: TravelPackage[];
}) {
  const photos = imagePaths(pack);
  const [active, setActive] = useState(0);
  const mainImage = photos[active] || photos[0];
  const photoCredit = destinations.find(
    (place) =>
      mainImage === `/images/${place.slug}.webp` ||
      mainImage === `/images/${place.slug}-wide.webp`,
  );
  return (
    <section className="tour-detail">
      <a className="underlink" href="/packages">
        ← All tour packages
      </a>
      <h2>{pack.title}</h2>
      <p className="tour-meta">
        {pack.duration}
        {pack.season_label ? ' · ' + pack.season_label : ''}
      </p>
      {mainImage && (
        <div className="tour-gallery">
          <a href={mainImage} target="_blank" rel="noreferrer">
            <img className="tour-main-image" src={mainImage} alt={pack.title} />
          </a>
          {photos.length > 1 && (
            <div className="tour-thumbnails">
              {photos.map((path, i) => (
                <button
                  key={path + i}
                  type="button"
                  aria-label={'View photo ' + (i + 1)}
                  aria-pressed={active === i}
                  onClick={() => setActive(i)}
                >
                  <img src={path} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {photoCredit?.source && (
        <small>
          <a href={photoCredit.source}>Original photograph</a> by{' '}
          {photoCredit.author} ·{' '}
          <a href={photoCredit.licenseUrl}>{photoCredit.license}</a> · cropped
          and resized.
        </small>
      )}
      <div className="tour-detail-grid">
        <div className="tour-description">
          <h3>About this tour</h3>
          <p>{pack.description}</p>
          <h3>Your journey plan</h3>
          {pack.itinerary ? (
            <ol className="tour-itinerary">
              {lines(pack.itinerary).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
          ) : (
            <p>Ask the owner for the itinerary.</p>
          )}
          {(
            [
              ['What is included', pack.inclusions],
              ['What is not included', pack.exclusions],
              ['Before you go', pack.before_you_go],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([heading, value]) => (
              <details key={heading}>
                <summary>{heading}</summary>
                <ul>
                  {lines(value).map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </details>
            ))}
        </div>
        <aside className="tour-reservation owner-card">
          <h3>Book this package</h3>
          <strong className="tour-price">{price(pack)}</strong>
          <p>{pack.duration}</p>
          <a className="button button-gold" href={bookingUrl(pack)}>
            Request this package
          </a>
          <p>
            Already booked? Use <a href="/find-booking">Find My Booking</a> to
            request additions to an existing reservation.
          </p>
          <small>
            No reservation is confirmed until the owner approves it.
          </small>
        </aside>
      </div>
      {other.length > 0 && (
        <>
          <h3>More tours to explore</h3>
          <div className="tour-grid">
            {other.slice(0, 3).map((p) => (
              <PackageCard key={p.id} pack={p} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function PackageCatalog({ detail = false }: { detail?: boolean }) {
  const [packages, setPackages] = useState<TravelPackage[] | null>(null);
  const [error, setError] = useState(false);
  const [id, setId] = useState('');
  useEffect(() => {
    setId(new URLSearchParams(location.search).get('id') || '');
    let cancelled = false;
    fetch('/api/v1/catalog', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error('Catalog unavailable');
        const data = (await r.json()) as { packages?: TravelPackage[] };
        if (!Array.isArray(data.packages))
          throw new Error('Catalog unavailable');
        if (!cancelled) setPackages(data.packages);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (error)
    return (
      <p role="alert">
        Tour packages are temporarily unavailable.{' '}
        <a href="/contact">Contact us</a>.
      </p>
    );
  if (!packages) return <p role="status">Loading tour packages…</p>;
  if (detail) {
    const pack = packages.find((p) => p.id === id);
    return pack ? (
      <PackageDetail
        key={pack.id}
        pack={pack}
        other={packages.filter((p) => p.id !== id)}
      />
    ) : (
      <p>
        This package is no longer available.{' '}
        <a href="/packages">Explore current packages</a>.
      </p>
    );
  }
  return (
    <section className="tour-catalog">
      {categories.map(([category, title]) => {
        const group = packages.filter((p) => p.category === category);
        return group.length > 0 ? (
          <section key={category}>
            <h2>{title}</h2>
            <div className="tour-grid">
              {group.map((p) => (
                <PackageCard key={p.id} pack={p} />
              ))}
            </div>
          </section>
        ) : null;
      })}
      {packages.length === 0 && (
        <p>No tour packages are currently published. Please check back soon.</p>
      )}
    </section>
  );
}
